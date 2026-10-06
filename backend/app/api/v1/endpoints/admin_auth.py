from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_admin
from app.core.database import get_session
from app.core.rate_limit import rate_limit
from app.core.security import create_access_token
from app.models import Organization
from app.schemas.admin import AccessToken, AdminOrganization, MagicLinkVerify
from app.services import auth_service

router = APIRouter(prefix="/admin/auth", tags=["admin: auth"])


@router.post(
    "/verify-magic-link",
    response_model=AccessToken,
    summary="Обменять одноразовый токен из Telegram на JWT",
    # Токен 256-битный и перебору не поддаётся; лимит — против шума и нагрузки на БД
    dependencies=[Depends(rate_limit("admin_verify", limit=10, window_seconds=60))],
)
async def verify_magic_link(
    payload: MagicLinkVerify, session: AsyncSession = Depends(get_session)
) -> AccessToken:
    # POST, а не GET: превью ссылок в Telegram/мессенджерах не должно «сжигать» одноразовый токен
    org = await auth_service.consume_magic_token(session, payload.token)
    await session.commit()
    token, expires_in = create_access_token(org.id)
    return AccessToken(access_token=token, expires_in=expires_in)


@router.get("/me", response_model=AdminOrganization, summary="Текущее СТО (проверка сессии)")
async def me(org: Organization = Depends(get_current_admin)) -> Organization:
    return org
