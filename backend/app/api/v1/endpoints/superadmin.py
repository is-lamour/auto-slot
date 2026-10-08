import hashlib
import hmac
import uuid

from fastapi import APIRouter, Depends, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_session
from app.core.errors import Conflict, NotFound, Unauthorized
from app.core.rate_limit import rate_limit
from app.core.security import create_superadmin_token, is_valid_superadmin_token
from app.models import Organization
from app.schemas.superadmin import (
    OrganizationCreate,
    OrganizationCreated,
    OrganizationLinks,
    OrganizationListItem,
    OrganizationLoginLink,
    OrganizationPatch,
    OrganizationUpdated,
    SuperadminLogin,
)
from app.services import auth_service, organization_service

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
    dependencies=[Depends(rate_limit("superadmin", limit=20, window_seconds=60)), Depends(require_superadmin)],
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


def _links(org: Organization) -> OrganizationLinks:
    settings = get_settings()
    bot = settings.telegram_bot_username
    return OrganizationLinks(
        name=org.name,
        slug=org.slug,
        telegram_linked=org.telegram_chat_id is not None,
        booking_url=f"{settings.admin_base_url.rstrip('/')}/b/{org.slug}",
        bind_url=f"https://t.me/{bot}?start={org.telegram_bind_token}" if bot else None,
        bind_group_url=f"https://t.me/{bot}?startgroup={org.telegram_bind_token}" if bot else None,
    )


router = APIRouter(
    prefix="/superadmin",
    tags=["superadmin"],
    # Лимит стоит до проверки ключа: перебор ключа упирается в 429
    dependencies=[Depends(rate_limit("superadmin", limit=20, window_seconds=60)), Depends(require_superadmin)],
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
    await session.commit()

    links = _links(org)
    return OrganizationCreated(
        id=org.id,
        name=org.name,
        slug=org.slug,
        booking_url=links.booking_url,
        bind_token=org.telegram_bind_token,
        bind_url=links.bind_url,
        bind_group_url=links.bind_group_url,
    )


def _list_item(o: Organization) -> OrganizationListItem:
    return OrganizationListItem(
        id=o.id, name=o.name, slug=o.slug, phone=o.phone, address=o.address, city=o.city, timezone=o.timezone,
        is_active=o.is_active, telegram_linked=o.telegram_chat_id is not None, created_at=o.created_at,
    )


@router.get(
    "/organizations",
    response_model=list[OrganizationListItem],
    summary="Все СТО: название, slug, контакты, пояс, активность, привязан ли Telegram (новые сверху)",
)
async def list_organizations(session: AsyncSession = Depends(get_session)) -> list[OrganizationListItem]:
    rows = await session.scalars(select(Organization).order_by(Organization.created_at.desc(), Organization.name))
    return [_list_item(o) for o in rows]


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
    return OrganizationUpdated(**_list_item(org).model_dump(), booking_url=_links(org).booking_url)


@router.get(
    "/organizations/{slug}/links",
    response_model=OrganizationLinks,
    summary="Ссылки СТО: страница записи и привязка бота (токены в списке СТО не отдаются)",
)
async def get_links(slug: str, session: AsyncSession = Depends(get_session)) -> OrganizationLinks:
    return _links(await organization_service.get_by_slug(session, slug.strip().lower()))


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
    token, ttl = await auth_service.issue_magic_token(session, org)
    await session.commit()
    return OrganizationLoginLink(login_url=auth_service.build_login_url(token), expires_in_minutes=ttl)
