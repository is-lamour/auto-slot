from fastapi import APIRouter, Depends, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AdminPrincipal, get_principal
from app.core.config import get_settings
from app.core.database import get_session
from app.core.errors import Conflict
from app.core.permissions import ALL_PERMISSIONS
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
    MagicLinkPreview,
    MagicLinkVerify,
    TelegramLink,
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
    target = await auth_service.consume_login_token(session, payload.token)
    await session.commit()
    if target.user is not None:
        token, expires_in = auth_service.token_for_user(target.user, impersonated=target.impersonated)
    else:
        token, expires_in = create_access_token(target.org.id, impersonated=target.impersonated)  # type: ignore[union-attr]
    return AccessToken(
        access_token=token, expires_in=expires_in, session=target.session, impersonated=target.impersonated  # type: ignore[arg-type]
    )


@router.post(
    "/preview-magic-link",
    response_model=MagicLinkPreview,
    summary="Кого впустит ссылка входа (токен не расходуется)",
    dependencies=[Depends(rate_limit("admin_verify", limit=10, window_seconds=60))],
)
async def preview_magic_link(
    payload: MagicLinkVerify, session: AsyncSession = Depends(get_session)
) -> MagicLinkPreview:
    target = await auth_service.preview_login_token(session, payload.token)
    if target.user is not None:
        company = await session.get(Company, target.user.company_id) if target.user.company_id else None
        detail = " · ".join(x for x in (company.name if company else None, target.user.title or target.user.role.value) if x)
        return MagicLinkPreview(
            kind="user", name=target.user.full_name, detail=detail or None,
            session=target.session, impersonated=target.impersonated,  # type: ignore[arg-type]
        )
    return MagicLinkPreview(
        kind="organization", name=target.org.name, detail=None,  # type: ignore[union-attr]
        session=target.session, impersonated=target.impersonated,  # type: ignore[arg-type]
    )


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
        permissions=[p for p in ALL_PERMISSIONS if p in principal.permissions],
        telegram_linked=bool(user and user.telegram_user_id),
        impersonated=principal.impersonated,
        user=(
            AdminUserRef(id=user.id, full_name=user.full_name, phone=user.phone, role=user.role, title=user.title)
            if user
            else None
        ),
        company=CompanyRef(id=company.id, name=company.name) if company else None,
        branches=[BranchRef(id=b.id, name=b.name, slug=b.slug) for b in branches],
    )



@router.post(
    "/telegram-link",
    response_model=TelegramLink,
    summary="Ссылка привязки Telegram к своему аккаунту (после неё /login в боте входит в кабинет)",
    responses={409: {"description": "Сессия по ссылке из Telegram без сотрудника или не задан TELEGRAM_BOT_USERNAME"}},
    dependencies=[Depends(rate_limit("telegram_link", limit=10, window_seconds=60))],
)
async def create_telegram_link(
    principal: AdminPrincipal = Depends(get_principal), session: AsyncSession = Depends(get_session)
) -> TelegramLink:
    if principal.user is None:
        raise Conflict("Привязка Telegram доступна сотрудникам, вошедшим по телефону и паролю")
    if principal.impersonated:
        raise Conflict("В режиме поддержки привязать Telegram нельзя")
    bot = get_settings().telegram_bot_username
    if not bot:
        raise Conflict("На сервере не задан TELEGRAM_BOT_USERNAME: бот недоступен")
    token, _ = await auth_service.issue_user_token(
        session,
        principal.user,
        purpose=auth_service.PURPOSE_TELEGRAM_LINK,
        ttl_minutes=auth_service.TELEGRAM_LINK_TTL_MINUTES,
    )
    await session.commit()
    return TelegramLink(
        url=f"https://t.me/{bot}?start={auth_service.TELEGRAM_LINK_PREFIX}{token}",
        expires_in_minutes=auth_service.TELEGRAM_LINK_TTL_MINUTES,
    )


@router.delete("/telegram-link", status_code=204, summary="Отвязать Telegram от своего аккаунта")
async def delete_telegram_link(
    principal: AdminPrincipal = Depends(get_principal), session: AsyncSession = Depends(get_session)
) -> Response:
    if principal.user is not None and not principal.impersonated:
        await auth_service.unlink_telegram(session, principal.user)
        await session.commit()
    return Response(status_code=204)
