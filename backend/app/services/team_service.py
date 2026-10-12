"""Команда: сотрудники и приглашения. Один набор функций для кабинета владельца и суперадминки.

Зона владельца: владелец сети — вся его сеть, остальные владельцы (и вход через Telegram) — одно СТО.
Чужие записи неотличимы от несуществующих (404), как и везде в /admin/*.
"""

import logging
import uuid
from datetime import datetime, timezone

from sqlalchemy import Select, delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AdminPrincipal
from app.core.errors import Conflict, Forbidden, NotFound
from app.core.permissions import ALL_PERMISSIONS, default_permissions
from app.models import Invite, Organization, User, UserRole
from app.schemas.team import InviteOut, TeamOut, UserOut, UserUpdate
from app.services import auth_service

log = logging.getLogger(__name__)


def user_out(user: User, org_names: dict[uuid.UUID, str]) -> UserOut:
    return UserOut(
        id=user.id,
        full_name=user.full_name,
        phone=user.phone,
        role=user.role,
        is_active=user.is_active,
        company_id=user.company_id,
        organization_id=user.organization_id,
        organization_name=org_names.get(user.organization_id) if user.organization_id else None,
        title=user.title,
        # Владельцу доступно всё: в списке показываем полный набор, а не пустое поле в БД
        permissions=list(ALL_PERMISSIONS) if user.role == UserRole.OWNER else list(user.permissions or []),
        telegram_linked=user.telegram_user_id is not None,
        created_at=user.created_at,
    )


def invite_out(invite: Invite, org_names: dict[uuid.UUID, str]) -> InviteOut:
    return InviteOut(
        id=invite.id,
        role=invite.role,
        company_id=invite.company_id,
        organization_id=invite.organization_id,
        organization_name=org_names.get(invite.organization_id) if invite.organization_id else None,
        phone=invite.phone,
        full_name=invite.full_name,
        title=invite.title,
        permissions=list(invite.permissions or []),
        reset=invite.user_id is not None,
        expires_at=invite.expires_at,
        created_at=invite.created_at,
    )


async def org_names(session: AsyncSession, ids: set[uuid.UUID | None]) -> dict[uuid.UUID, str]:
    wanted = {i for i in ids if i is not None}
    if not wanted:
        return {}
    rows = await session.execute(select(Organization.id, Organization.name).where(Organization.id.in_(wanted)))
    return {row.id: row.name for row in rows}


def _live_invites(query: Select, now: datetime) -> Select:
    return query.where(Invite.used_at.is_(None), Invite.expires_at > now)


def _scope(model: type[User] | type[Invite], principal: AdminPrincipal):
    if principal.company_wide:
        return model.company_id == principal.company_id
    return model.organization_id == principal.org.id


async def list_team(session: AsyncSession, principal: AdminPrincipal, *, now: datetime | None = None) -> TeamOut:
    now = now or datetime.now(timezone.utc)
    users = list(
        await session.scalars(
            select(User).where(_scope(User, principal)).order_by(User.is_active.desc(), User.full_name)
        )
    )
    invites = list(
        await session.scalars(
            _live_invites(select(Invite).where(_scope(Invite, principal)), now).order_by(Invite.created_at.desc())
        )
    )
    names = await org_names(session, {u.organization_id for u in users} | {i.organization_id for i in invites})
    return TeamOut(users=[user_out(u, names) for u in users], invites=[invite_out(i, names) for i in invites])


async def create_invite(
    session: AsyncSession,
    principal: AdminPrincipal,
    *,
    role: UserRole,
    organization_id: uuid.UUID,
    phone: str | None,
    full_name: str | None,
    title: str | None = None,
    permissions: list[str] | None = None,
) -> tuple[Invite, str]:
    # Только в филиалы из своей зоны; чужой организации «не существует»
    if organization_id not in principal.branch_ids:
        raise NotFound("Филиал не найден")
    org = await session.get(Organization, organization_id)
    if org is None:
        raise NotFound("Филиал не найден")
    granted = default_permissions(role.value) if permissions is None else permissions
    ensure_can_grant(principal, granted)
    # derive: ссылку можно показать повторно (токен считается из JWT_SECRET, в БД только его хэш)
    return await auth_service.issue_invite(
        session,
        role=role,
        company_id=org.company_id,
        organization_id=org.id,
        phone=phone,
        full_name=full_name,
        title=title,
        permissions=granted,
        derive=True,
    )


async def _manageable_invite(session: AsyncSession, principal: AdminPrincipal, invite_id: uuid.UUID) -> Invite:
    """Живое приглашение в зоне владельца, ссылку которого ему можно видеть (чужие id — 404).
    Ссылка равна доступу: приглашения владельцев и права шире своих через кабинет не выдаются."""
    now = datetime.now(timezone.utc)
    invite = await session.scalar(
        _live_invites(select(Invite).where(Invite.id == invite_id, _scope(Invite, principal)), now)
    )
    if invite is None:
        raise NotFound("Приглашение не найдено или уже недействительно")
    if invite.role == UserRole.OWNER:
        raise Forbidden("Приглашения владельцев выдаёт только администратор платформы")
    if invite.user_id is not None:
        # «Вернуть доступ»: по этой ссылке задаётся пароль сотрудника — те же правила, что для сброса пароля
        await _manageable_user(session, principal, invite.user_id)
    ensure_can_grant(principal, list(invite.permissions or []))
    return invite


async def invite_link(session: AsyncSession, principal: AdminPrincipal, invite_id: uuid.UUID) -> tuple[Invite, str]:
    """Повторно показать ссылку приглашения (409 — ссылку не восстановить, нужно перевыпустить)."""
    invite = await _manageable_invite(session, principal, invite_id)
    return invite, auth_service.recover_invite_token(invite)


async def reissue_invite(
    session: AsyncSession, principal: AdminPrincipal, invite_id: uuid.UUID
) -> tuple[Invite, str]:
    """Новая ссылка с новым сроком; прежняя перестаёт работать."""
    invite = await _manageable_invite(session, principal, invite_id)
    return await auth_service.reissue_invite(session, invite)


async def revoke_invite(session: AsyncSession, principal: AdminPrincipal, invite_id: uuid.UUID) -> None:
    invite = await session.scalar(
        select(Invite).where(Invite.id == invite_id, Invite.used_at.is_(None), _scope(Invite, principal))
    )
    if invite is None:
        raise NotFound("Приглашение не найдено")
    await session.execute(delete(Invite).where(Invite.id == invite.id))


def ensure_can_grant(principal: AdminPrincipal, permissions: list[str] | tuple[str, ...]) -> None:
    """Выдать можно только то, что есть у самого: сотрудник с team:manage не поднимает права выше своих."""
    extra = set(permissions) - principal.permissions
    if extra:
        raise Forbidden("Нельзя выдать права, которых нет у вас: " + ", ".join(sorted(extra)))


async def _manageable_user(session: AsyncSession, principal: AdminPrincipal, user_id: uuid.UUID) -> User:
    """Сотрудник в зоне владельца, которым ему можно управлять (чужие id — 404)."""
    user = await session.scalar(select(User).where(User.id == user_id, _scope(User, principal)))
    if user is None:
        raise NotFound("Сотрудник не найден")
    if principal.user is not None and user.id == principal.user.id:
        raise Forbidden("Нельзя менять самого себя")
    if user.role == UserRole.OWNER:
        raise Forbidden("Владельца меняет только администратор платформы")
    # Тот, кто сам не владелец, не трогает сотрудников с правами шире своих
    ensure_can_grant(principal, list(user.permissions or []))
    return user


async def update_user(
    session: AsyncSession, principal: AdminPrincipal, user_id: uuid.UUID, data: UserUpdate
) -> User:
    """Увольнение/восстановление, должность и права сотрудника в зоне владельца (чужие id — 404)."""
    user = await _manageable_user(session, principal, user_id)

    changes = data.model_dump(exclude_unset=True)
    if "permissions" in changes:
        ensure_can_grant(principal, changes["permissions"])
        user.permissions = changes["permissions"]
    if "title" in changes:
        user.title = changes["title"]
    if "is_active" in changes:
        user.is_active = changes["is_active"]
        if not user.is_active:
            # Увольнение отзывает сессии: после восстановления старые JWT не оживают
            await auth_service.revoke_sessions(session, user)
    await session.flush()
    return user


async def delete_user(session: AsyncSession, principal: AdminPrincipal, user_id: uuid.UUID) -> None:
    """Удалить сотрудника навсегда (ошибочно добавленного). Мягкий вариант — увольнение (is_active=false)."""
    user = await _manageable_user(session, principal, user_id)
    log.warning(
        "Team user deleted: id=%s org=%s by=%s", user.id, user.organization_id,
        principal.user.id if principal.user else f"telegram:{principal.org.id}",
    )
    await auth_service.delete_user(session, user)


async def reset_password_link(
    session: AsyncSession, principal: AdminPrincipal, user_id: uuid.UUID
) -> tuple[str, datetime]:
    """Одноразовая ссылка сброса пароля сотрудника: владелец передаёт её лично (WhatsApp, Telegram)."""
    user = await _manageable_user(session, principal, user_id)
    if not user.is_active:
        raise Conflict("Сотрудник уволен: сначала восстановите его")
    return await auth_service.issue_password_reset(session, user)
