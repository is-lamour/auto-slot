import hashlib
import hmac

from fastapi import APIRouter, Depends, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_session
from app.core.errors import NotFound, Unauthorized
from app.core.rate_limit import rate_limit
from app.schemas.superadmin import OrganizationCreate, OrganizationCreated
from app.services import organization_service

_bearer = HTTPBearer(auto_error=False, description="SUPERADMIN_API_KEY из окружения сервера")


def _digest(value: str) -> bytes:
    return hashlib.sha256(value.encode()).digest()


async def require_superadmin(credentials: HTTPAuthorizationCredentials | None = Depends(_bearer)) -> None:
    key = get_settings().superadmin_api_key
    if key is None:
        # Ключ не задан — API выключено, и снаружи оно неотличимо от несуществующего пути
        raise NotFound("Not Found")
    if credentials is None or not hmac.compare_digest(
        _digest(credentials.credentials), _digest(key.get_secret_value())
    ):
        raise Unauthorized("Неверный ключ")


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

    settings = get_settings()
    bot = settings.telegram_bot_username
    return OrganizationCreated(
        id=org.id,
        name=org.name,
        slug=org.slug,
        booking_url=f"{settings.admin_base_url.rstrip('/')}/b/{org.slug}",
        bind_token=org.telegram_bind_token,
        bind_url=f"https://t.me/{bot}?start={org.telegram_bind_token}" if bot else None,
        bind_group_url=f"https://t.me/{bot}?startgroup={org.telegram_bind_token}" if bot else None,
    )
