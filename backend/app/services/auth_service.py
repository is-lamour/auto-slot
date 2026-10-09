import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import (
    Conflict,
    InvalidInvite,
    InvalidRequest,
    PhoneAlreadyRegistered,
    RateLimited,
    Unauthorized,
)
from app.core.permissions import default_permissions
from app.core.phone import normalize_phone
from app.core.rate_limit import SlidingWindowLimiter, _limiters
from app.core.security import (
    burn_password_check,
    create_user_token,
    derive_invite_token,
    hash_password_async,
    hash_token,
    new_magic_token,
    verify_password_async,
)
from app.models import AdminLoginToken, Company, Invite, Organization, User, UserRole
from app.schemas.admin import InvitePreview

INVALID_LINK = "Ссылка входа недействительна или устарела. Отправьте боту /login ещё раз"
INVALID_INVITE = "Ссылка-приглашение недействительна или устарела. Попросите отправить новую"


def build_login_url(token: str) -> str:
    return f"{get_settings().admin_base_url.rstrip('/')}/admin/auth?token={token}"


PURPOSE_LOGIN = "login"  # вход по ссылке из бота
PURPOSE_IMPERSONATE = "impersonate"  # вход суперадмина: короткая вкладочная сессия
PURPOSE_TELEGRAM_LINK = "telegram_link"  # привязка Telegram-аккаунта к сотруднику (не вход)
TELEGRAM_LINK_PREFIX = "ulink_"  # t.me/<бот>?start=ulink_<токен>
TELEGRAM_LINK_TTL_MINUTES = 15


@dataclass
class LoginTarget:
    """Кого впускает одноразовая ссылка: СТО (Telegram-сессия старой схемы) либо сотрудника."""

    purpose: str
    org: Organization | None = None
    user: User | None = None

    @property
    def impersonated(self) -> bool:
        return self.purpose == PURPOSE_IMPERSONATE

    @property
    def session(self) -> str:
        """tab — сессия живёт только во вкладке и не затирает постоянный вход в браузере."""
        return "tab" if self.impersonated else "persistent"


async def issue_magic_token(
    session: AsyncSession, org: Organization, *, purpose: str = PURPOSE_LOGIN, now: datetime | None = None
) -> tuple[str, int]:
    """Выдаёт новый одноразовый токен. Прежние токены СТО той же цели гасятся: «живая» ссылка одна
    (ссылка суперадмина не отзывает ссылку из бота и наоборот). Возвращает (токен, ttl в минутах)."""
    now = now or datetime.now(timezone.utc)
    ttl = get_settings().admin_magic_link_ttl_minutes
    # Заодно чистим мусор: использованные и просроченные токены СТО больше не нужны
    await session.execute(
        delete(AdminLoginToken).where(
            AdminLoginToken.organization_id == org.id,
            AdminLoginToken.user_id.is_(None),
            AdminLoginToken.purpose == purpose,
        )
    )
    token = new_magic_token()
    session.add(
        AdminLoginToken(
            organization_id=org.id,
            purpose=purpose,
            token_hash=hash_token(token),
            expires_at=now + timedelta(minutes=ttl),
        )
    )
    await session.flush()
    return token, ttl


async def issue_user_token(
    session: AsyncSession,
    user: User,
    *,
    purpose: str = PURPOSE_LOGIN,
    ttl_minutes: int | None = None,
    now: datetime | None = None,
) -> tuple[str, int]:
    """Одноразовый токен сотрудника: вход через бота, вход суперадмина «как владелец», привязка Telegram."""
    now = now or datetime.now(timezone.utc)
    ttl = ttl_minutes or get_settings().admin_magic_link_ttl_minutes
    await session.execute(
        delete(AdminLoginToken).where(AdminLoginToken.user_id == user.id, AdminLoginToken.purpose == purpose)
    )
    token = new_magic_token()
    session.add(
        AdminLoginToken(
            user_id=user.id, purpose=purpose, token_hash=hash_token(token), expires_at=now + timedelta(minutes=ttl)
        )
    )
    await session.flush()
    return token, ttl


async def _live_token_row(
    session: AsyncSession, token: str, now: datetime, *, lock: bool
) -> AdminLoginToken:
    query = select(AdminLoginToken).where(AdminLoginToken.token_hash == hash_token(token))
    if lock:
        query = query.with_for_update()
    row = await session.scalar(query)
    if row is None or row.used_at is not None or row.expires_at <= now:
        raise Unauthorized(INVALID_LINK)
    return row


async def _target_of(session: AsyncSession, row: AdminLoginToken) -> LoginTarget:
    """Цель токена, если она всё ещё пускается (иначе Unauthorized)."""
    if row.purpose == PURPOSE_TELEGRAM_LINK:
        raise Unauthorized(INVALID_LINK)  # это не ссылка входа
    if row.organization_id is not None:
        org = await session.get(Organization, row.organization_id)
        # чат отвязан или СТО отключено после выдачи ссылки
        if org is None or org.telegram_chat_id is None or not org.is_active:
            raise Unauthorized(INVALID_LINK)
        return LoginTarget(purpose=row.purpose, org=org)
    user = await session.get(User, row.user_id) if row.user_id else None
    if user is None or not await user_can_login(session, user):
        raise Unauthorized(INVALID_LINK)
    return LoginTarget(purpose=row.purpose, user=user)


async def consume_login_token(session: AsyncSession, token: str, *, now: datetime | None = None) -> LoginTarget:
    """Гасит токен (single-use) и возвращает, кого он впускает. Строка берётся FOR UPDATE:
    два параллельных запроса с одним токеном — успешен ровно один."""
    now = now or datetime.now(timezone.utc)
    row = await _live_token_row(session, token, now, lock=True)
    target = await _target_of(session, row)
    row.used_at = now
    await session.flush()
    return target


async def preview_login_token(session: AsyncSession, token: str, *, now: datetime | None = None) -> LoginTarget:
    """Кого впустит ссылка — без расхода токена: страница входа предупреждает, что сессия будет заменена."""
    row = await _live_token_row(session, token, now or datetime.now(timezone.utc), lock=False)
    return await _target_of(session, row)


async def consume_link_token(session: AsyncSession, token: str, *, now: datetime | None = None) -> User:
    """Токен привязки Telegram (его присылает бот): гасит и возвращает сотрудника."""
    now = now or datetime.now(timezone.utc)
    row = await _live_token_row(session, token, now, lock=True)
    user = await session.get(User, row.user_id) if row.user_id else None
    if row.purpose != PURPOSE_TELEGRAM_LINK or user is None or not user.is_active:
        raise Unauthorized(INVALID_LINK)
    row.used_at = now
    await session.flush()
    return user


async def find_user_by_telegram(session: AsyncSession, telegram_user_id: int) -> User | None:
    return await session.scalar(select(User).where(User.telegram_user_id == telegram_user_id))


async def link_telegram(session: AsyncSession, user: User, telegram_user_id: int) -> None:
    other = await find_user_by_telegram(session, telegram_user_id)
    if other is not None and other.id != user.id:
        raise Conflict("Этот Telegram-аккаунт уже привязан к другому сотруднику")
    user.telegram_user_id = telegram_user_id
    await session.flush()


async def unlink_telegram(session: AsyncSession, user: User) -> None:
    user.telegram_user_id = None
    await session.flush()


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
        await burn_password_check(password)
        raise Unauthorized(INVALID_CREDENTIALS) from None

    limiter = _failed_logins()
    enforce = get_settings().rate_limit_enabled
    retry_after = limiter.peek(normalized) if enforce else None
    if retry_after is not None:
        raise RateLimited("Слишком много неудачных попыток входа. Попробуйте позже", retry_after)

    user = await session.scalar(select(User).where(User.phone == normalized))
    ok = False
    if user is None:
        await burn_password_check(password)
    else:
        ok = await verify_password_async(password, user.password_hash)
    if not ok or user is None or not await user_can_login(session, user):
        if enforce:
            limiter.hit(normalized)
        raise Unauthorized(INVALID_CREDENTIALS)
    return user


async def user_can_login(session: AsyncSession, user: User) -> bool:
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


def token_for_user(user: User, *, impersonated: bool = False) -> tuple[str, int]:
    return create_user_token(
        user.id,
        role=user.role.value,
        company_id=user.company_id,
        organization_id=user.organization_id,
        impersonated=impersonated,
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
    title: str | None = None,
    permissions: list[str] | None = None,
    user_id: uuid.UUID | None = None,
    derive: bool = False,
    now: datetime | None = None,
) -> tuple[Invite, str]:
    """Создаёт приглашение. Возвращает (строка, токен): токен в БД не хранится, лежит только его SHA-256.

    derive=True (приглашения суперадмина): токен считается из JWT_SECRET и id, поэтому ссылку можно показать
    повторно. user_id — приглашение «вернуть доступ» существующему сотруднику (задаст новый пароль).
    permissions не заданы — права по умолчанию для роли; у OWNER права не хранятся (ему доступно всё)."""
    now = now or datetime.now(timezone.utc)
    if user_id is None and phone is not None:
        if await session.scalar(select(User.id).where(User.phone == phone)) is not None:
            raise PhoneAlreadyRegistered("Этот номер уже зарегистрирован")
    if role == UserRole.OWNER:
        permissions = []
    elif permissions is None:
        permissions = default_permissions(role.value)
    invite_id = uuid.uuid4()
    token = derive_invite_token(invite_id) if derive else new_magic_token()
    invite = Invite(
        id=invite_id,
        token_hash=hash_token(token),
        company_id=company_id,
        organization_id=organization_id,
        role=role,
        phone=phone,
        full_name=full_name,
        title=title,
        permissions=list(permissions),
        user_id=user_id,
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
        title=invite.title,
        reset=invite.user_id is not None,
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

    if invite.user_id is not None:
        # «Вернуть доступ»: пользователь уже есть, меняем только пароль (имя, номер и права остаются)
        existing = await session.get(User, invite.user_id)
        if existing is None or not existing.is_active:
            raise InvalidInvite(INVALID_INVITE)
        existing.password_hash = await hash_password_async(password)
        invite.used_at = now
        await session.flush()
        return existing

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
        password_hash=await hash_password_async(password),
        full_name=name,
        # Сеть берём у СТО на момент регистрации: приглашение могло быть выдано до привязки СТО к сети
        company_id=org.company_id if org is not None else invite.company_id,
        organization_id=invite.organization_id,
        role=invite.role,
        title=invite.title,
        permissions=list(invite.permissions or []),
    )
    session.add(user)
    invite.used_at = now
    try:
        await session.flush()
    except IntegrityError:  # параллельная регистрация того же номера
        await session.rollback()
        raise PhoneAlreadyRegistered(taken) from None
    return user
