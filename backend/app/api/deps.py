import re
import uuid
from dataclasses import dataclass

from fastapi import Depends, Header, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.errors import Forbidden, Unauthorized
from app.core.permissions import ALL_PERMISSIONS, CLIENTS_VIEW_PHONE
from app.core.security import decode_session
from app.models import Organization, User, UserRole

# auto_error=False: отсутствие заголовка превращаем в наш 401 с единым форматом ошибки
_bearer = HTTPBearer(auto_error=False, description="JWT из POST /admin/auth/login или /admin/auth/verify-magic-link")

SESSION_INVALID = "Сессия недействительна или истекла"
FORBIDDEN_BRANCH_CODE = "forbidden_branch"


class ForbiddenBranch(Forbidden):
    code = FORBIDDEN_BRANCH_CODE


class RoleForbidden(Forbidden):
    code = "role_forbidden"


class PermissionDenied(Forbidden):
    code = "permission_denied"


class DemoForbidden(Forbidden):
    code = "demo_forbidden"


DEMO_FORBIDDEN_MESSAGE = "В демо-режиме изменение настроек недоступно"
# Что демо-сессии (JWT с claim demo) МОЖНО менять: статусы записей и быстрые записи. Всё остальное, что не читает
# (GET/HEAD/OPTIONS), запрещено по умолчанию: новый изменяющий эндпоинт автоматически закрыт для демо.
_DEMO_WRITE_ALLOWED = (
    ("POST", re.compile(r"/admin/bookings/quick$")),
    ("PATCH", re.compile(r"/admin/bookings/[0-9a-fA-F-]{36}/status$")),
)
_SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})


def ensure_demo_may(request: Request) -> None:
    if request.method in _SAFE_METHODS:
        return
    path = request.url.path
    if any(request.method == m and rx.search(path) for m, rx in _DEMO_WRITE_ALLOWED):
        return
    raise DemoForbidden(DEMO_FORBIDDEN_MESSAGE)


@dataclass
class AdminPrincipal:
    """Кто делает запрос и в контексте какого филиала.

    user is None — сессия по ссылке из Telegram: она не привязана к сотруднику и даёт права владельца
    своего СТО (как до появления ролей).
    """

    org: Organization  # активный филиал: весь /admin/* скоупится только по нему
    role: UserRole
    user: User | None
    company_id: uuid.UUID | None
    branch_ids: list[uuid.UUID]  # филиалы, доступные пользователю (активные)
    permissions: frozenset[str] = frozenset(ALL_PERMISSIONS)  # OWNER и Telegram-сессия: всё
    impersonated: bool = False  # вход суперадмина (режим поддержки)
    demo: bool = False  # публичная демо-сессия: телефоны клиентов скрыты, настройки менять нельзя

    def has(self, permission: str) -> bool:
        return permission in self.permissions

    def has_any(self, *permissions: str) -> bool:
        return any(p in self.permissions for p in permissions)

    def ensure(self, *permissions: str) -> None:
        """Нужно любое из перечисленных прав."""
        if not self.has_any(*permissions):
            raise PermissionDenied("Недостаточно прав для этого действия")

    @property
    def company_wide(self) -> bool:
        """Владелец сети: видит все её филиалы и может переключаться между ними."""
        return self.user is not None and self.user.organization_id is None


def _parse_branch(raw: str | None) -> uuid.UUID | None:
    if raw is None or not raw.strip():
        return None
    try:
        return uuid.UUID(raw.strip())
    except ValueError:
        raise ForbiddenBranch("Филиал недоступен") from None


async def _legacy_principal(session: AsyncSession, org_id: uuid.UUID) -> AdminPrincipal:
    org = await session.get(Organization, org_id)
    # Чат отвязан = доступ отозван: JWT остаётся «живым» до exp, но не пускает
    # Отключённое суперадмином СТО тоже не пускаем, даже с ещё живым JWT
    if org is None or org.telegram_chat_id is None or not org.is_active:
        raise Unauthorized(SESSION_INVALID)
    return AdminPrincipal(
        org=org, role=UserRole.OWNER, user=None, company_id=org.company_id, branch_ids=[org.id]
    )


def _user_permissions(user: User) -> frozenset[str]:
    # У владельца права не хранятся: ему доступно всё. У остальных — выданный владельцем список
    if user.role == UserRole.OWNER:
        return frozenset(ALL_PERMISSIONS)
    return frozenset(user.permissions or ())


def _session_permissions(user: User, demo: bool) -> frozenset[str]:
    """Права сессии. В демо у посетителей общий аккаунт, а записи в нём могут содержать чужие телефоны
    (демо-запись через виджет): право clients:view_phone снимается, на клиент уходит маска."""
    perms = _user_permissions(user)
    return perms - {CLIENTS_VIEW_PHONE} if demo else perms


async def _user_principal(
    session: AsyncSession,
    user_id: uuid.UUID,
    requested: uuid.UUID | None,
    impersonated: bool,
    token_version: int = 0,
    demo: bool = False,
) -> AdminPrincipal:
    user = await session.get(User, user_id)
    # Уволенный сотрудник теряет доступ немедленно, даже с неистёкшим JWT.
    # Версия не совпала — сессию отозвали: сброс пароля, увольнение или «разлогинить»
    if user is None or not user.is_active or user.token_version != token_version:
        raise Unauthorized(SESSION_INVALID)

    if user.organization_id is not None:
        org = await session.get(Organization, user.organization_id)
        if org is None or not org.is_active:
            raise Unauthorized(SESSION_INVALID)
        return AdminPrincipal(
            org=org, role=user.role, user=user, company_id=org.company_id, branch_ids=[org.id],
            permissions=_session_permissions(user, demo), impersonated=impersonated, demo=demo,
        )

    # Владелец всей сети: филиалы берём из БД, а не из токена — привязка СТО к сети может поменяться
    branches = list(
        await session.scalars(
            select(Organization)
            .where(Organization.company_id == user.company_id, Organization.is_active.is_(True))
            .order_by(Organization.created_at, Organization.name)
        )
    )
    if not branches:
        raise Forbidden("В сети нет доступных филиалов")
    if requested is None:
        org = branches[0]
    else:
        org = next((b for b in branches if b.id == requested), None)
        if org is None:
            raise ForbiddenBranch("Филиал недоступен")
    return AdminPrincipal(
        org=org, role=user.role, user=user, company_id=user.company_id, branch_ids=[b.id for b in branches],
        permissions=_session_permissions(user, demo), impersonated=impersonated, demo=demo,
    )


async def get_principal(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    session: AsyncSession = Depends(get_session),
    x_organization_id: str | None = Header(
        default=None,
        description="Активный филиал. Учитывается только у владельца сети; остальным переключаться некуда, "
        "заголовок игнорируется",
    ),
) -> AdminPrincipal:
    if credentials is None:
        raise Unauthorized("Требуется вход")
    claims = decode_session(credentials.credentials)
    if claims.demo:
        ensure_demo_may(request)  # до обращений к БД: лишнее изменение отвергается сразу
    if claims.is_user:
        return await _user_principal(
            session,
            claims.subject_id,
            _parse_branch(x_organization_id),
            claims.impersonated,
            claims.token_version,
            claims.demo,
        )
    principal = await _legacy_principal(session, claims.subject_id)
    principal.impersonated = claims.impersonated
    return principal


async def get_current_admin(principal: AdminPrincipal = Depends(get_principal)) -> Organization:
    """СТО (активный филиал), от имени которого работает админ. Весь /admin/* скоупится только по ней."""
    return principal.org


def require_permission(*permissions: str):
    """Зависимость: нужно любое из перечисленных прав (иначе 403 permission_denied)."""

    async def dependency(principal: AdminPrincipal = Depends(get_principal)) -> AdminPrincipal:
        principal.ensure(*permissions)
        return principal

    return dependency


def require_role(*roles: UserRole):
    """Зависимость: пускает только перечисленные роли (остальным 403 role_forbidden)."""
    allowed = frozenset(roles)

    async def dependency(principal: AdminPrincipal = Depends(get_principal)) -> AdminPrincipal:
        if principal.role not in allowed:
            raise RoleForbidden("Недостаточно прав для этого действия")
        return principal

    return dependency


# Права по эндпоинтам (см. SYSTEM_CONTEXT.md, раздел 21). Список постов и услуг читают все, кто работает с записями:
# сетка и Quick Booking без них не строятся. Профиль и настройки СТО — только OWNER (у них нет отдельного права)
require_owner = require_role(UserRole.OWNER)
