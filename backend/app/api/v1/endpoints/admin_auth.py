from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AdminPrincipal, get_principal
from app.core.database import get_session
from app.core.rate_limit import rate_limit
from app.core.security import create_access_token
from app.models import Company, Organization
from app.schemas.admin import (
    AccessToken,
    AdminMe,
    AdminUserRef,
    BranchRef,
    CompanyRef,
    LoginRequest,
    MagicLinkVerify,
)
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


@router.post(
    "/login",
    response_model=AccessToken,
    summary="Вход сотрудника по телефону и паролю",
    responses={401: {"description": "Неверный телефон или пароль (одинаково для всех причин отказа)"}},
    # 10/мин на IP (в офисе за одним NAT входят несколько человек) + 10 неудач за 15 минут на номер
    dependencies=[Depends(rate_limit("admin_login", limit=10, window_seconds=60))],
)
async def login(payload: LoginRequest, session: AsyncSession = Depends(get_session)) -> AccessToken:
    user = await auth_service.login_with_password(session, payload.phone, payload.password)
    token, expires_in = auth_service.token_for_user(user)
    return AccessToken(access_token=token, expires_in=expires_in)


@router.get("/me", response_model=AdminMe, summary="Текущий филиал, роль и доступные филиалы (проверка сессии)")
async def me(
    principal: AdminPrincipal = Depends(get_principal), session: AsyncSession = Depends(get_session)
) -> AdminMe:
    org = principal.org
    branches = await session.scalars(
        select(Organization)
        .where(Organization.id.in_(principal.branch_ids))
        .order_by(Organization.created_at, Organization.name)
    )
    company = await session.get(Company, principal.company_id) if principal.company_id else None
    user = principal.user
    return AdminMe(
        id=org.id,
        name=org.name,
        slug=org.slug,
        timezone=org.timezone,
        currency=org.currency,  # type: ignore[arg-type]
        role=principal.role,
        user=AdminUserRef(id=user.id, full_name=user.full_name, phone=user.phone, role=user.role) if user else None,
        company=CompanyRef(id=company.id, name=company.name) if company else None,
        branches=[BranchRef(id=b.id, name=b.name, slug=b.slug) for b in branches],
    )
