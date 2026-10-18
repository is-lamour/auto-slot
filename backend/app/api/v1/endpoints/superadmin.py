import hashlib
import hmac
import uuid
from datetime import datetime, timezone

from pydantic import BaseModel, ConfigDict
from fastapi import APIRouter, Depends, Query, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_session
from app.core.errors import Conflict, NotFound, Unauthorized
from app.core.rate_limit import failure_guard, rate_limit
from app.core.security import create_superadmin_token, is_valid_superadmin_token
from app.models import Company, Invite, Organization, User, UserRole
from app.schemas.superadmin import (
    AccountInvite,
    Accounts,
    AccountUser,
    CompanyCreate,
    CompanyDetail,
    CompanyListItem,
    CompanyPatch,
    OrganizationCreate,
    OrganizationBindLinks,
    OrganizationCreated,
    OrganizationDeletionImpact,
    OrganizationLinks,
    OrganizationListItem,
    OrganizationLoginLink,
    OrganizationPatch,
    OrganizationUpdated,
    OwnerStatus,
    SetUserPassword,
    SuperadminLogin,
    UserPatch,
)
from app.schemas.team import InviteCreated, InviteLink, OwnerInviteCreate, ResetPasswordLink, UserOut
from app.services import auth_service, company_service, organization_service, team_service

_bearer = HTTPBearer(auto_error=False, description="SUPERADMIN_API_KEY из окружения сервера (для curl и скриптов)")

# Сессия веб-входа. httpOnly: JS страницы её не видит; Path: уходит только на superadmin API
SESSION_COOKIE = "autoslot_sa"
COOKIE_PATH = "/api/v1/superadmin"


def _digest(value: str) -> bytes:
    return hashlib.sha256(value.encode()).digest()


def _configured_key() -> str:
    key = get_settings().effective_superadmin_key
    if key is None:
        # Ключ не задан — API выключено, и снаружи оно неотличимо от несуществующего пути
        raise NotFound("Not Found")
    return key.get_secret_value()


def _key_matches(candidate: str, key: str) -> bool:
    return hmac.compare_digest(_digest(candidate), _digest(key))


async def require_superadmin(
    request: Request, credentials: HTTPAuthorizationCredentials | None = Depends(_bearer)
) -> None:
    """Пускает по Bearer-ключу (curl, скрипты) или по cookie-сессии веб-входа."""
    key = _configured_key()
    if credentials is not None:
        if not _key_matches(credentials.credentials, key):
            raise Unauthorized("Неверный ключ")
        return
    token = request.cookies.get(SESSION_COOKIE)
    if not token or not is_valid_superadmin_token(token, key):
        raise Unauthorized("Требуется вход")


# Авторизованный суперадмин не ограничен: сессия и ключ уже защищают. Считаются только отказы (неверный ключ,
# чужая или истёкшая cookie) — на них и стоит лимит против подбора ключа
_auth_failures = failure_guard(
    "superadmin_auth_failed", limit=20, window_seconds=60, message="Слишком много неудачных попыток. Попробуйте чуть позже"
)


async def superadmin_access(
    request: Request, credentials: HTTPAuthorizationCredentials | None = Depends(_bearer)
) -> None:
    """require_superadmin + лимит на неудачные попытки. Исчерпанный лимит проверяется до ключа."""
    _configured_key()  # API выключено — 404 раньше любых счётчиков
    _auth_failures.check(request)
    try:
        await require_superadmin(request, credentials)
    except Unauthorized:
        _auth_failures.record(request)
        raise


# ───────────────────────────── веб-вход: ключ → cookie ─────────────────────────────

auth_router = APIRouter(prefix="/superadmin/auth", tags=["superadmin"])


@auth_router.post(
    "/login",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Вход по ключу: ставит httpOnly-cookie с сессией",
    # Отдельный и более строгий лимит, чем у остального API: это единственное место, где ключ подбирают
    dependencies=[Depends(rate_limit("superadmin_login", limit=5, window_seconds=60))],
)
async def login(payload: SuperadminLogin) -> Response:
    key = _configured_key()
    if not _key_matches(payload.key.strip(), key):
        raise Unauthorized("Неверный ключ")
    token, max_age = create_superadmin_token(key)
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=max_age,
        path=COOKIE_PATH,
        httponly=True,
        # Strict: cookie не уходит с запросами, начатыми с чужих сайтов (CSRF). В dev сайт на http://localhost —
        # там Secure-cookie браузер бы не сохранил
        samesite="strict",
        secure=get_settings().app_env == "prod",
    )
    return response


@auth_router.get(
    "/session",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Проверка сессии: 204 — вход выполнен, 401 — нужен вход",
    dependencies=[Depends(superadmin_access)],
)
async def session_status() -> Response:
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@auth_router.post("/logout", status_code=status.HTTP_204_NO_CONTENT, summary="Выход: стирает cookie сессии")
async def logout() -> Response:
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    response.delete_cookie(
        SESSION_COOKIE, path=COOKIE_PATH, httponly=True, samesite="strict", secure=get_settings().app_env == "prod"
    )
    return response


def _bind_urls(token: str) -> tuple[str | None, str | None]:
    bot = get_settings().telegram_bot_username
    if not bot:
        return None, None
    return f"https://t.me/{bot}?start={token}", f"https://t.me/{bot}?startgroup={token}"


def _links(org: Organization) -> OrganizationLinks:
    """Ссылки СТО без токена привязки: в БД лежит только его хэш, открытый токен отдаёт выпуск (bind-token)."""
    settings = get_settings()
    active = organization_service.bind_link_active(org)
    return OrganizationLinks(
        name=org.name,
        slug=org.slug,
        telegram_linked=org.telegram_chat_id is not None,
        booking_url=f"{settings.admin_base_url.rstrip('/')}/b/{org.slug}",
        bind_url=None,
        bind_group_url=None,
        bind_link_expires_at=org.telegram_bind_token_expires_at if active else None,
    )


router = APIRouter(
    prefix="/superadmin",
    tags=["superadmin"],
    # Лимит только на неудачные попытки и стоит до проверки ключа: перебор ключа упирается в 429
    dependencies=[Depends(superadmin_access)],
)


@router.post(
    "/organizations",
    response_model=OrganizationCreated,
    status_code=status.HTTP_201_CREATED,
    summary="Создать СТО (1 пост «Пост 1», график Пн–Сб 09:00–18:00) и получить ссылку привязки бота",
)
async def create_organization(
    payload: OrganizationCreate, session: AsyncSession = Depends(get_session)
) -> OrganizationCreated:
    org = await organization_service.create_organization(session, **payload.model_dump())
    token = organization_service.issue_bind_token(org)  # открытый токен виден только в этом ответе
    await session.commit()

    links = _links(org)
    bind_url, bind_group_url = _bind_urls(token)
    return OrganizationCreated(
        id=org.id,
        name=org.name,
        slug=org.slug,
        booking_url=links.booking_url,
        bind_token=token,
        bind_url=bind_url,
        bind_group_url=bind_group_url,
    )


def _list_item(o: Organization, companies: dict[uuid.UUID, str] | None = None) -> OrganizationListItem:
    return OrganizationListItem(
        id=o.id, name=o.name, slug=o.slug, phone=o.phone, address=o.address, city=o.city, timezone=o.timezone,
        is_active=o.is_active, telegram_linked=o.telegram_chat_id is not None, created_at=o.created_at,
        company_id=o.company_id, company_name=(companies or {}).get(o.company_id) if o.company_id else None,
    )


@router.get(
    "/organizations",
    response_model=list[OrganizationListItem],
    summary="Все СТО: название, slug, контакты, пояс, активность, привязан ли Telegram (новые сверху)",
)
async def list_organizations(session: AsyncSession = Depends(get_session)) -> list[OrganizationListItem]:
    rows = await session.scalars(select(Organization).order_by(Organization.created_at.desc(), Organization.name))
    companies = await company_service.company_names(session)
    return [_list_item(o, companies) for o in rows]


@router.patch(
    "/organizations/{org_id}",
    response_model=OrganizationUpdated,
    summary="Изменить СТО: название, slug, адрес, телефон, пояс, активность",
    responses={
        409: {"description": "slug занят (code=slug_already_exists) или пояс нельзя менять при активных записях"},
        422: {"description": "Формат slug/полей или зарезервированный slug (code=reserved_slug)"},
    },
)
async def update_organization(
    org_id: uuid.UUID, payload: OrganizationPatch, session: AsyncSession = Depends(get_session)
) -> OrganizationUpdated:
    org = await session.get(Organization, org_id)
    if org is None:
        raise NotFound("СТО не найдено")
    await organization_service.update_organization(session, org, payload)
    await session.commit()
    await session.refresh(org)
    companies = await company_service.company_names(session)
    return OrganizationUpdated(**_list_item(org, companies).model_dump(), booking_url=_links(org).booking_url)


async def _get_org(session: AsyncSession, org_id: uuid.UUID) -> Organization:
    org = await session.get(Organization, org_id)
    if org is None:
        raise NotFound("СТО не найдено")
    return org


@router.get(
    "/organizations/{org_id}/deletion-impact",
    response_model=OrganizationDeletionImpact,
    summary="Что исчезнет при удалении СТО: записи (в том числе предстоящие), сотрудники, приглашения",
)
async def organization_deletion_impact(
    org_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> OrganizationDeletionImpact:
    return await organization_service.deletion_impact(session, await _get_org(session, org_id))


@router.delete(
    "/organizations/{org_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Удалить СТО навсегда: записи, посты, услуги, график, сотрудники и приглашения; slug и чат освобождаются",
)
async def delete_organization(org_id: uuid.UUID, session: AsyncSession = Depends(get_session)) -> Response:
    await organization_service.delete_organization(session, await _get_org(session, org_id))
    await session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/organizations/{slug}/links",
    response_model=OrganizationLinks,
    summary="Ссылки СТО: страница записи и срок действующей ссылки привязки (сам токен не отдаётся: см. bind-token)",
)
async def get_links(slug: str, session: AsyncSession = Depends(get_session)) -> OrganizationLinks:
    return _links(await organization_service.get_by_slug(session, slug.strip().lower()))


@router.post(
    "/organizations/{org_id}/bind-token",
    response_model=OrganizationBindLinks,
    summary="Выпустить новую ссылку привязки бота (7 дней); прежняя ссылка перестаёт работать",
    responses={404: {"description": "СТО не найдено"}},
)
async def issue_bind_link(org_id: uuid.UUID, session: AsyncSession = Depends(get_session)) -> OrganizationBindLinks:
    org = await _get_org(session, org_id)
    token = organization_service.issue_bind_token(org)
    await session.commit()
    bind_url, bind_group_url = _bind_urls(token)
    return OrganizationBindLinks(
        bind_token=token,
        bind_url=bind_url,
        bind_group_url=bind_group_url,
        expires_at=org.telegram_bind_token_expires_at,
    )


@router.post(
    "/organizations/{slug}/login-link",
    response_model=OrganizationLoginLink,
    summary="Одноразовая ссылка входа в админку СТО (для техподдержки)",
)
async def create_login_link(slug: str, session: AsyncSession = Depends(get_session)) -> OrganizationLoginLink:
    org = await organization_service.get_by_slug(session, slug.strip().lower())
    if not org.is_active:
        raise Conflict("СТО отключено: вход в его админку закрыт. Сначала включите СТО")
    if org.telegram_chat_id is None:
        # Вход по ссылке требует привязанного чата (см. auth_service.consume_magic_token)
        raise Conflict("СТО ещё не привязало Telegram: вход по ссылке станет доступен после привязки")
    # Прежняя «живая» ссылка этого СТО гасится — как при повторной команде /login
    # Ссылка суперадмина — отдельная «цель»: не отзывает ссылку владельца из бота и открывает вкладочную сессию
    token, ttl = await auth_service.issue_magic_token(session, org, purpose=auth_service.PURPOSE_IMPERSONATE)
    await session.commit()
    return OrganizationLoginLink(login_url=auth_service.build_login_url(token), expires_in_minutes=ttl)


# ───────────────────────────── сети (companies) ─────────────────────────────


def _company_url(company: Company) -> str | None:
    if company.slug is None:
        return None
    base = get_settings().admin_base_url.rstrip("/")
    return f"{base}/b/{company.slug}"


def _company_item(
    company: Company, counts: dict[uuid.UUID, int], owner: OwnerStatus | None = None
) -> CompanyListItem:
    return CompanyListItem(
        id=company.id,
        name=company.name,
        slug=company.slug,
        booking_url=_company_url(company),
        branches_count=counts.get(company.id, 0),
        created_at=company.created_at,
        owner=owner or OwnerStatus(state="none"),
    )


@router.get(
    "/companies",
    response_model=list[CompanyListItem],
    summary="Все сети СТО: название, адрес витрины, число филиалов (новые сверху)",
)
async def list_companies(session: AsyncSession = Depends(get_session)) -> list[CompanyListItem]:
    counts = await company_service.branch_counts(session)
    companies = list(await session.scalars(select(Company).order_by(Company.created_at.desc(), Company.name)))
    owners = await company_service.owner_statuses(session, [c.id for c in companies])
    return [_company_item(c, counts, owners.get(c.id)) for c in companies]


@router.post(
    "/companies",
    response_model=CompanyListItem,
    status_code=status.HTTP_201_CREATED,
    summary="Создать сеть СТО (slug необязателен: он включает витрину /b/<slug> с выбором филиала)",
    responses={
        409: {"description": "slug занят СТО или другой сетью (code=slug_already_exists)"},
        422: {"description": "Формат slug или зарезервированный slug (code=reserved_slug)"},
    },
)
async def create_company(payload: CompanyCreate, session: AsyncSession = Depends(get_session)) -> CompanyListItem:
    company = await company_service.create_company(session, name=payload.name, slug=payload.slug)
    await session.commit()
    return _company_item(company, {})


@router.get(
    "/companies/{company_id}",
    response_model=CompanyDetail,
    summary="Сеть целиком: филиалы, сотрудники и действующие приглашения",
)
async def get_company(company_id: uuid.UUID, session: AsyncSession = Depends(get_session)) -> CompanyDetail:
    company = await company_service.get_company(session, company_id)
    branches = list(
        await session.scalars(
            select(Organization)
            .where(Organization.company_id == company.id)
            .order_by(Organization.created_at, Organization.name)
        )
    )
    users = list(
        await session.scalars(select(User).where(User.company_id == company.id).order_by(User.role, User.full_name))
    )
    now = datetime.now(timezone.utc)
    invites = list(
        await session.scalars(
            select(Invite)
            .where(Invite.company_id == company.id, Invite.used_at.is_(None), Invite.expires_at > now)
            .order_by(Invite.created_at.desc())
        )
    )
    names = await team_service.org_names(
        session, {u.organization_id for u in users} | {i.organization_id for i in invites}
    )
    owners = await company_service.owner_statuses(session, [company.id])
    item = _company_item(company, {company.id: len(branches)}, owners.get(company.id))
    return CompanyDetail(
        **item.model_dump(),
        branches=[_list_item(b, {company.id: company.name}) for b in branches],
        users=[team_service.user_out(u, names) for u in users],
        invites=[team_service.invite_out(i, names) for i in invites],
    )


@router.patch(
    "/companies/{company_id}",
    response_model=CompanyListItem,
    summary="Изменить сеть: название, slug витрины (null — убрать витрину)",
)
async def update_company(
    company_id: uuid.UUID, payload: CompanyPatch, session: AsyncSession = Depends(get_session)
) -> CompanyListItem:
    company = await company_service.get_company(session, company_id)
    await company_service.update_company(session, company, payload)
    await session.commit()
    owners = await company_service.owner_statuses(session, [company.id])
    return _company_item(company, await company_service.branch_counts(session), owners.get(company.id))


@router.delete(
    "/companies/{company_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Удалить сеть без филиалов вместе с её владельцами и приглашениями",
    responses={409: {"description": "К сети привязаны СТО (code=company_has_branches)"}},
)
async def delete_company(company_id: uuid.UUID, session: AsyncSession = Depends(get_session)) -> Response:
    await company_service.delete_company(session, await company_service.get_company(session, company_id))
    await session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ───────────────────────────── приглашения владельцев и пользователи ─────────────────────────────


@router.post(
    "/invites",
    response_model=InviteCreated,
    status_code=status.HTTP_201_CREATED,
    summary="Ссылка-приглашение для владельца: всей сети (company_id) или одного СТО (organization_id)",
)
async def create_owner_invite(
    payload: OwnerInviteCreate, session: AsyncSession = Depends(get_session)
) -> InviteCreated:
    invite, token = await company_service.issue_owner_invite(
        session,
        company_id=payload.company_id,
        organization_id=payload.organization_id,
        phone=payload.phone,
        full_name=payload.full_name,
    )
    await session.commit()
    return InviteCreated(id=invite.id, invite_url=auth_service.build_invite_url(token), expires_at=invite.expires_at)


@router.delete(
    "/invites/{invite_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Отозвать неиспользованное приглашение"
)
async def revoke_invite(invite_id: uuid.UUID, session: AsyncSession = Depends(get_session)) -> Response:
    await company_service.revoke_invite(session, invite_id)
    await session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.patch(
    "/users/{user_id}",
    response_model=UserOut,
    summary="Отключить / включить пользователя (в том числе владельца); сессия отзывается сразу",
)
async def update_user(
    user_id: uuid.UUID, payload: UserPatch, session: AsyncSession = Depends(get_session)
) -> UserOut:
    user = await company_service.set_user_active(session, user_id, payload.is_active)
    await session.commit()
    return team_service.user_out(user, await team_service.org_names(session, {user.organization_id}))


# ───────────── вход как владелец сети (режим поддержки), ссылки и перевыпуск ─────────────


class LoginAsOwnerBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    user_id: uuid.UUID | None = None


@router.post(
    "/companies/{company_id}/login-as-owner",
    response_model=OrganizationLoginLink,
    summary="Одноразовая ссылка входа в кабинет владельца сети (режим поддержки, сессия только во вкладке)",
    responses={409: {"description": "У сети нет активного владельца или активных филиалов"}},
)
async def login_as_owner(
    company_id: uuid.UUID,
    payload: LoginAsOwnerBody | None = None,
    session: AsyncSession = Depends(get_session),
) -> OrganizationLoginLink:
    token, ttl, _user = await company_service.login_as_owner(
        session, company_id, payload.user_id if payload else None
    )
    await session.commit()
    return OrganizationLoginLink(login_url=auth_service.build_login_url(token), expires_in_minutes=ttl)


@router.get(
    "/invites/{invite_id}/link",
    response_model=InviteLink,
    summary="Повторно показать ссылку живого приглашения (токен пересчитывается из JWT_SECRET)",
    responses={409: {"description": "Ссылку восстановить нельзя (сменился JWT_SECRET) — перевыпустите"}},
)
async def get_invite_link(invite_id: uuid.UUID, session: AsyncSession = Depends(get_session)) -> InviteLink:
    invite, token = await company_service.invite_link(session, invite_id)
    return InviteLink(invite_url=auth_service.build_invite_url(token), expires_at=invite.expires_at)


@router.post(
    "/invites/{invite_id}/reissue",
    response_model=InviteCreated,
    status_code=status.HTTP_201_CREATED,
    summary="Перевыпустить приглашение: старая ссылка отзывается, новая живёт заново",
)
async def reissue_invite(invite_id: uuid.UUID, session: AsyncSession = Depends(get_session)) -> InviteCreated:
    invite, token = await company_service.reissue_invite(session, invite_id)
    await session.commit()
    return InviteCreated(id=invite.id, invite_url=auth_service.build_invite_url(token), expires_at=invite.expires_at)


@router.post(
    "/users/{user_id}/reset-invite",
    response_model=InviteCreated,
    status_code=status.HTTP_201_CREATED,
    summary="Вернуть доступ существующему владельцу/сотруднику: ссылка, по которой он задаст новый пароль",
)
async def create_reset_invite(user_id: uuid.UUID, session: AsyncSession = Depends(get_session)) -> InviteCreated:
    invite, token = await company_service.issue_reset_invite(session, user_id)
    await session.commit()
    return InviteCreated(id=invite.id, invite_url=auth_service.build_invite_url(token), expires_at=invite.expires_at)


# ───────────────────────────── пользователи и доступы ─────────────────────────────


@router.get(
    "/users",
    response_model=Accounts,
    summary="Все аккаунты и неиспользованные приглашения; фильтры: роль, СТО, сеть, активность, поиск",
)
async def list_users(
    role: UserRole | None = None,
    organization_id: uuid.UUID | None = None,
    company_id: uuid.UUID | None = None,
    is_active: bool | None = None,
    q: str | None = Query(default=None, max_length=100, description="Имя или цифры телефона"),
    session: AsyncSession = Depends(get_session),
) -> Accounts:
    users, invites = await company_service.list_accounts(
        session,
        role=role,
        organization_id=organization_id,
        company_id=company_id,
        is_active=is_active,
        q=q.strip() if q and q.strip() else None,
    )
    orgs = await team_service.org_names(
        session, {u.organization_id for u in users} | {i.organization_id for i in invites}
    )
    companies = await company_service.company_names(session)
    now = datetime.now(timezone.utc)
    return Accounts(
        users=[
            AccountUser(
                **team_service.user_out(u, orgs).model_dump(),
                company_name=companies.get(u.company_id) if u.company_id else None,
            )
            for u in users
        ],
        invites=[
            AccountInvite(
                **team_service.invite_out(i, orgs).model_dump(),
                company_name=companies.get(i.company_id) if i.company_id else None,
                status="pending" if i.expires_at > now else "expired",
            )
            for i in invites
        ],
    )


@router.post(
    "/users/{user_id}/reset-password-link",
    response_model=ResetPasswordLink,
    status_code=status.HTTP_201_CREATED,
    summary="Одноразовая ссылка сброса пароля (24 часа): пользователь задаёт новый пароль, старые сессии гаснут",
    responses={409: {"description": "Пользователь отключён"}},
)
async def create_reset_password_link(
    user_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> ResetPasswordLink:
    url, expires_at = await company_service.reset_password_link(session, user_id)
    await session.commit()
    return ResetPasswordLink(reset_url=url, expires_at=expires_at)


@router.post(
    "/users/{user_id}/set-password",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Задать пароль вручную: старые сессии и ссылка сброса пароля гаснут (token_version + 1)",
    responses={422: {"description": "Пароль короче 8 символов или длиннее 72 байт"}},
)
async def set_user_password(
    user_id: uuid.UUID, payload: SetUserPassword, session: AsyncSession = Depends(get_session)
) -> Response:
    await company_service.set_user_password(session, user_id, payload.new_password)
    await session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/users/{user_id}/login-link",
    response_model=OrganizationLoginLink,
    summary="Одноразовая ссылка входа в кабинет пользователя любой роли (режим поддержки, сессия только во вкладке)",
    responses={409: {"description": "Пользователь отключён или у него нет активного СТО / филиала"}},
)
async def create_user_login_link(
    user_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> OrganizationLoginLink:
    token, ttl, _user = await company_service.login_as_user(session, user_id)
    await session.commit()
    return OrganizationLoginLink(login_url=auth_service.build_login_url(token), expires_in_minutes=ttl)


@router.post(
    "/users/{user_id}/revoke-sessions",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Принудительно разлогинить: все выданные JWT и ссылки входа пользователя перестают работать",
)
async def revoke_user_sessions(user_id: uuid.UUID, session: AsyncSession = Depends(get_session)) -> Response:
    await company_service.revoke_user_sessions(session, user_id)
    await session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete(
    "/users/{user_id}/telegram",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Сбросить привязку Telegram: пользователь привяжет свой аккаунт заново из профиля",
)
async def unlink_user_telegram(user_id: uuid.UUID, session: AsyncSession = Depends(get_session)) -> Response:
    await company_service.unlink_user_telegram(session, user_id)
    await session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete(
    "/users/{user_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Удалить аккаунт навсегда (в том числе владельца); записи клиентов остаются, телефон освобождается",
)
async def delete_user(user_id: uuid.UUID, session: AsyncSession = Depends(get_session)) -> Response:
    await company_service.delete_user(session, user_id)
    await session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
