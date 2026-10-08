import hashlib
import hmac

from fastapi import APIRouter, Depends, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_session
from app.core.errors import Conflict, NotFound, Unauthorized
from app.core.rate_limit import rate_limit
from app.models import Organization
from app.schemas.superadmin import (
    OrganizationCreate,
    OrganizationCreated,
    OrganizationLinks,
    OrganizationListItem,
    OrganizationLoginLink,
)
from app.services import auth_service, organization_service

_bearer = HTTPBearer(auto_error=False, description="SUPERADMIN_API_KEY из окружения сервера")


def _digest(value: str) -> bytes:
    return hashlib.sha256(value.encode()).digest()


async def require_superadmin(credentials: HTTPAuthorizationCredentials | None = Depends(_bearer)) -> None:
    key = get_settings().effective_superadmin_key
    if key is None:
        # Ключ не задан — API выключено, и снаружи оно неотличимо от несуществующего пути
        raise NotFound("Not Found")
    if credentials is None or not hmac.compare_digest(
        _digest(credentials.credentials), _digest(key.get_secret_value())
    ):
        raise Unauthorized("Неверный ключ")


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


@router.get(
    "/organizations",
    response_model=list[OrganizationListItem],
    summary="Все СТО: название, slug, телефон, город, привязан ли Telegram (новые сверху)",
)
async def list_organizations(session: AsyncSession = Depends(get_session)) -> list[OrganizationListItem]:
    rows = await session.scalars(select(Organization).order_by(Organization.created_at.desc(), Organization.name))
    return [
        OrganizationListItem(
            id=o.id, name=o.name, slug=o.slug, phone=o.phone, city=o.city,
            telegram_linked=o.telegram_chat_id is not None, created_at=o.created_at,
        )
        for o in rows
    ]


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
    if org.telegram_chat_id is None:
        # Вход по ссылке требует привязанного чата (см. auth_service.consume_magic_token)
        raise Conflict("СТО ещё не привязало Telegram: вход по ссылке станет доступен после привязки")
    # Прежняя «живая» ссылка этого СТО гасится — как при повторной команде /login
    token, ttl = await auth_service.issue_magic_token(session, org)
    await session.commit()
    return OrganizationLoginLink(login_url=auth_service.build_login_url(token), expires_in_minutes=ttl)
