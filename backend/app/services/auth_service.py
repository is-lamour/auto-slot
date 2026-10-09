import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import InvalidInvite, InvalidRequest, PhoneAlreadyRegistered, RateLimited, Unauthorized
from app.core.phone import normalize_phone
from app.core.rate_limit import SlidingWindowLimiter, _limiters
from app.core.security import (
    burn_password_check,
    create_user_token,
    hash_password,
    hash_token,
    new_magic_token,
    verify_password,
)
from app.models import AdminLoginToken, Company, Invite, Organization, User, UserRole
from app.schemas.admin import InvitePreview

INVALID_LINK = "Ссылка входа недействительна или устарела. Отправьте боту /login ещё раз"
INVALID_INVITE = "Ссылка-приглашение недействительна или устарела. Попросите отправить новую"


def build_login_url(token: str) -> str:
    return f"{get_settings().admin_base_url.rstrip('/')}/admin/auth?token={token}"


async def issue_magic_token(
    session: AsyncSession, org: Organization, *, now: datetime | None = None
) -> tuple[str, int]:
    """Выдаёт новый одноразовый токен. Прежние незаюзанные токены СТО гасятся:
    «живая» ссылка всегда одна. Возвращает (токен, ttl в минутах)."""
    now = now or datetime.now(timezone.utc)
    ttl = get_settings().admin_magic_link_ttl_minutes
    # Заодно чистим мусор: использованные и просроченные токены СТО больше не нужны
    await session.execute(delete(AdminLoginToken).where(AdminLoginToken.organization_id == org.id))
    token = new_magic_token()
    session.add(
        AdminLoginToken(
            organization_id=org.id, token_hash=hash_token(token), expires_at=now + timedelta(minutes=ttl)
        )
    )
    await session.flush()
    return token, ttl


async def consume_magic_token(
    session: AsyncSession, token: str, *, now: datetime | None = None
) -> Organization:
    """Гасит токен (single-use) и возвращает СТО. Строка берётся FOR UPDATE:
    два параллельных запроса с одним токеном — успешен ровно один."""
    now = now or datetime.now(timezone.utc)
    row = await session.scalar(
        select(AdminLoginToken).where(AdminLoginToken.token_hash == hash_token(token)).with_for_update()
    )
    if row is None or row.used_at is not None or row.expires_at <= now:
        raise Unauthorized(INVALID_LINK)
    org = await session.get(Organization, row.organization_id)
    # чат отвязан или СТО отключено после выдачи ссылки
    if org is None or org.telegram_chat_id is None or not org.is_active:
        raise Unauthorized(INVALID_LINK)
    row.used_at = now
    await session.flush()
    return org


# ───────────────────────── вход по телефону и паролю ─────────────────────────

INVALID_CREDENTIALS = "Неверный телефон или пароль"
# Неудачные попытки на один номер: лимит по IP не спасает от подбора с ботнета
_FAILED_LOGIN_LIMIT = 10
_FAILED_LOGIN_WINDOW = 15 * 60


def _failed_logins() -> SlidingWindowLimiter:
    return _limiters.setdefault("login_failed", SlidingWindowLimiter(_FAILED_LOGIN_LIMIT, _FAILED_LOGIN_WINDOW))


async def login_with_password(session: AsyncSession, phone: str, password: str) -> User:
    """Проверяет пару телефон+пароль. Любая причина отказа даёт один и тот же ответ: по нему нельзя понять,
    зарегистрирован ли номер, и время ответа у неизвестного номера такое же."""
    try:
        normalized = normalize_phone(phone)
    except ValueError:
        burn_password_check(password)
        raise Unauthorized(INVALID_CREDENTIALS) from None

    limiter = _failed_logins()
    enforce = get_settings().rate_limit_enabled
    retry_after = limiter.peek(normalized) if enforce else None
    if retry_after is not None:
        raise RateLimited("Слишком много неудачных попыток входа. Попробуйте позже", retry_after)

    user = await session.scalar(select(User).where(User.phone == normalized))
    ok = False
    if user is None:
        burn_password_check(password)
    else:
        ok = verify_password(password, user.password_hash)
    if not ok or user is None or not await _user_can_login(session, user):
        if enforce:
            limiter.hit(normalized)
        raise Unauthorized(INVALID_CREDENTIALS)
    return user


async def _user_can_login(session: AsyncSession, user: User) -> bool:
    if not user.is_active:
        return False
    if user.organization_id is not None:
        org = await session.get(Organization, user.organization_id)
        return org is not None and org.is_active
    # Владелец сети: хотя бы один действующий филиал
    return (
        await session.scalar(
            select(Organization.id)
            .where(Organization.company_id == user.company_id, Organization.is_active.is_(True))
            .limit(1)
        )
        is not None
    )


def token_for_user(user: User) -> tuple[str, int]:
    return create_user_token(
        user.id, role=user.role.value, company_id=user.company_id, organization_id=user.organization_id
    )


# ───────────────────────────── приглашения ─────────────────────────────


def build_invite_url(token: str) -> str:
    return f"{get_settings().admin_base_url.rstrip('/')}/invite/accept?token={token}"


async def issue_invite(
    session: AsyncSession,
    *,
    role: UserRole,
    company_id: uuid.UUID | None,
    organization_id: uuid.UUID | None,
    phone: str | None = None,
    full_name: str | None = None,
    now: datetime | None = None,
) -> tuple[Invite, str]:
    """Создаёт приглашение. Возвращает (строка, токен): токен существует только здесь, в БД лежит его SHA-256."""
    now = now or datetime.now(timezone.utc)
    if phone is not None and await session.scalar(select(User.id).where(User.phone == phone)) is not None:
        raise PhoneAlreadyRegistered("Этот номер уже зарегистрирован")
    token = new_magic_token()
    invite = Invite(
        token_hash=hash_token(token),
        company_id=company_id,
        organization_id=organization_id,
        role=role,
        phone=phone,
        full_name=full_name,
        expires_at=now + timedelta(hours=get_settings().invite_ttl_hours),
    )
    session.add(invite)
    await session.flush()
    return invite, token


async def _load_invite(
    session: AsyncSession, token: str, now: datetime, *, lock: bool
) -> tuple[Invite, Organization | None, Company | None]:
    query = select(Invite).where(Invite.token_hash == hash_token(token))
    if lock:
        query = query.with_for_update()
    invite = await session.scalar(query)
    if invite is None or invite.used_at is not None or invite.expires_at <= now:
        raise InvalidInvite(INVALID_INVITE)
    org = await session.get(Organization, invite.organization_id) if invite.organization_id else None
    if invite.organization_id and (org is None or not org.is_active):
        raise InvalidInvite(INVALID_INVITE)
    company_id = org.company_id if org is not None else invite.company_id
    company = await session.get(Company, company_id) if company_id else None
    return invite, org, company


async def preview_invite(session: AsyncSession, token: str, *, now: datetime | None = None) -> InvitePreview:
    invite, org, company = await _load_invite(session, token, now or datetime.now(timezone.utc), lock=False)
    return InvitePreview(
        company_name=company.name if company else None,
        organization_name=org.name if org else None,
        role=invite.role,
        phone=invite.phone,
        full_name=invite.full_name,
    )


async def accept_invite(
    session: AsyncSession,
    *,
    token: str,
    full_name: str | None,
    phone: str | None,
    password: str,
    now: datetime | None = None,
) -> User:
    """Гасит приглашение и заводит сотрудника. Строка берётся FOR UPDATE: параллельные принятия одной ссылки
    не создают двух пользователей."""
    now = now or datetime.now(timezone.utc)
    invite, org, _company = await _load_invite(session, token, now, lock=True)

    if invite.phone is not None:
        if phone is not None and phone != invite.phone:
            raise InvalidRequest("Эта ссылка выдана на другой номер телефона")
        phone = invite.phone
    if phone is None:
        raise InvalidRequest("Укажите номер телефона")
    name = full_name or invite.full_name
    if not name or len(name) < 2:
        raise InvalidRequest("Укажите имя (не короче 2 символов)")

    taken = "Этот номер уже зарегистрирован. Войдите по телефону и паролю"
    if await session.scalar(select(User.id).where(User.phone == phone)) is not None:
        raise PhoneAlreadyRegistered(taken)

    user = User(
        phone=phone,
        password_hash=hash_password(password),
        full_name=name,
        # Сеть берём у СТО на момент регистрации: приглашение могло быть выдано до привязки СТО к сети
        company_id=org.company_id if org is not None else invite.company_id,
        organization_id=invite.organization_id,
        role=invite.role,
    )
    session.add(user)
    invite.used_at = now
    try:
        await session.flush()
    except IntegrityError:  # параллельная регистрация того же номера
        await session.rollback()
        raise PhoneAlreadyRegistered(taken) from None
    return user
