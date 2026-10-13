"""JWT-сессии админки и хеширование magic-токенов."""

import base64
import hashlib
import hmac
import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import anyio
import anyio.to_thread
import bcrypt
import jwt

from app.core.config import get_settings
from app.core.errors import Unauthorized

ALGORITHM = "HS256"
AUDIENCE = "autoslot-admin"

# Без JWT_SECRET (только dev) ключ случайный на процесс: сессии не переживают перезапуск
_ephemeral_secret = secrets.token_urlsafe(48)


def _secret() -> str:
    configured = get_settings().jwt_secret
    return configured.get_secret_value() if configured else _ephemeral_secret


def new_magic_token() -> str:
    return secrets.token_urlsafe(32)


def new_manage_token() -> str:
    """Секрет в ссылке на талон клиента: 192 бита, не угадывается."""
    return secrets.token_urlsafe(24)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


SUPERADMIN_AUDIENCE = "autoslot-superadmin"


def _superadmin_key_fingerprint(key: str) -> str:
    """Отпечаток ключа суперадмина в его сессии: сменили SUPERADMIN_API_KEY — все сессии недействительны."""
    return hmac.new(_secret().encode(), key.encode(), hashlib.sha256).hexdigest()


def create_superadmin_token(key: str, now: datetime | None = None) -> tuple[str, int]:
    """Сессия суперадмина после входа по ключу. Возвращает (jwt, expires_in_seconds)."""
    now = now or datetime.now(timezone.utc)
    ttl = timedelta(days=get_settings().superadmin_session_days)
    payload = {
        "sub": "superadmin",
        "aud": SUPERADMIN_AUDIENCE,
        "kfp": _superadmin_key_fingerprint(key),
        "iat": now,
        "exp": now + ttl,
    }
    return jwt.encode(payload, _secret(), algorithm=ALGORITHM), int(ttl.total_seconds())


def is_valid_superadmin_token(token: str, key: str) -> bool:
    """Подпись, срок, аудитория (JWT мастера сюда не подходит) и отпечаток действующего ключа."""
    try:
        payload = jwt.decode(
            token, _secret(), algorithms=[ALGORITHM], audience=SUPERADMIN_AUDIENCE, options={"require": ["exp"]}
        )
    except jwt.PyJWTError:
        return False
    return hmac.compare_digest(str(payload.get("kfp", "")), _superadmin_key_fingerprint(key))


def _session_ttl(impersonated: bool, demo: bool = False) -> timedelta:
    settings = get_settings()
    if demo:
        return timedelta(hours=settings.demo_session_hours)
    return timedelta(hours=settings.impersonation_session_hours if impersonated else settings.admin_session_hours)


def create_access_token(
    organization_id: uuid.UUID, now: datetime | None = None, *, impersonated: bool = False
) -> tuple[str, int]:
    """Возвращает (jwt, expires_in_seconds). impersonated — вход суперадмина: короткий срок и отметка imp."""
    now = now or datetime.now(timezone.utc)
    ttl = _session_ttl(impersonated)
    payload: dict = {"sub": str(organization_id), "aud": AUDIENCE, "iat": now, "exp": now + ttl}
    if impersonated:
        payload["imp"] = True
    return jwt.encode(payload, _secret(), algorithm=ALGORITHM), int(ttl.total_seconds())


@dataclass(frozen=True)
class SessionClaims:
    """Содержимое JWT мастера. subject_id — id пользователя (is_user) либо id СТО (вход через Telegram)."""

    subject_id: uuid.UUID
    is_user: bool
    impersonated: bool = False
    token_version: int = 0  # tv; у JWT, выданных до появления версий, поля нет — это версия 0
    demo: bool = False  # публичная демо-сессия с лендинга: ограниченные права (см. api/deps.py)


def create_user_token(
    user_id: uuid.UUID,
    *,
    role: str,
    company_id: uuid.UUID | None,
    organization_id: uuid.UUID | None,
    token_version: int = 0,
    now: datetime | None = None,
    impersonated: bool = False,
    demo: bool = False,
) -> tuple[str, int]:
    """JWT сотрудника (v=2). role/company_id/organization_id — подсказка клиенту: сервер перечитывает их из БД
    на каждом запросе, поэтому увольнение и смена роли действуют сразу. tv — версия сессий (users.token_version):
    JWT со старой версией не принимается. Возвращает (jwt, expires_in_seconds)."""
    now = now or datetime.now(timezone.utc)
    impersonated = impersonated or demo  # демо-сессия — вкладочная, с отметкой imp
    ttl = _session_ttl(impersonated, demo)
    payload = {
        "sub": str(user_id),
        "aud": AUDIENCE,
        "v": 2,
        "tv": token_version,
        "role": role,
        "company_id": str(company_id) if company_id else None,
        "organization_id": str(organization_id) if organization_id else None,
        "iat": now,
        "exp": now + ttl,
    }
    if impersonated:
        payload["imp"] = True
    if demo:
        payload["demo"] = True
    return jwt.encode(payload, _secret(), algorithm=ALGORITHM), int(ttl.total_seconds())


def decode_session(token: str) -> SessionClaims:
    """Подпись, срок, аудитория; любая проблема с токеном — Unauthorized."""
    try:
        payload = jwt.decode(
            token, _secret(), algorithms=[ALGORITHM], audience=AUDIENCE, options={"require": ["exp", "sub"]}
        )
        return SessionClaims(
            subject_id=uuid.UUID(payload["sub"]),
            is_user=payload.get("v") == 2,
            impersonated=bool(payload.get("imp")),
            token_version=int(payload.get("tv", 0)),
            demo=bool(payload.get("demo")),
        )
    except (jwt.PyJWTError, ValueError, KeyError, TypeError) as exc:
        raise Unauthorized("Сессия недействительна или истекла") from exc


def derive_invite_token(invite_id: uuid.UUID) -> str:
    """Токен приглашения, выданного суперадмином, пересчитывается из JWT_SECRET и id: так ссылку можно показать
    повторно, а в БД по-прежнему лежит только её SHA-256. Смена JWT_SECRET (или dev без секрета после
    перезапуска) ломает пересчёт — тогда остаётся перевыпустить приглашение."""
    mac = hmac.new(_secret().encode(), b"invite:" + invite_id.bytes, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(mac).rstrip(b"=").decode()


# ───────────────────────────── пароли ─────────────────────────────

PASSWORD_MIN = 8
PASSWORD_MAX_BYTES = 72  # предел bcrypt: больше он молча обрезает


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt(rounds=get_settings().bcrypt_rounds)).decode()


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode()[:PASSWORD_MAX_BYTES], password_hash.encode())
    except ValueError:
        return False


# bcrypt с cost 12 занимает сотни миллисекунд CPU. В обработчиках запросов он идёт только через *_async:
# в отдельном потоке, иначе единственный event loop стоял бы на каждом входе (записи клиентов и вебхук тоже).
# Свой лимит потоков: поток логинов не должен занять все ядра и общий пул anyio
PASSWORD_HASH_CONCURRENCY = 4
_hash_limiter: anyio.CapacityLimiter | None = None


def _password_limiter() -> anyio.CapacityLimiter:
    # Создаём лениво: лимитер привязывается к работающему event loop
    global _hash_limiter
    if _hash_limiter is None:
        _hash_limiter = anyio.CapacityLimiter(PASSWORD_HASH_CONCURRENCY)
    return _hash_limiter


async def hash_password_async(password: str) -> str:
    return await anyio.to_thread.run_sync(hash_password, password, limiter=_password_limiter())


async def verify_password_async(password: str, password_hash: str) -> bool:
    return await anyio.to_thread.run_sync(verify_password, password, password_hash, limiter=_password_limiter())


_dummy_hash: str | None = None


async def burn_password_check(password: str) -> None:
    """Для неизвестного номера тратим столько же времени, сколько на реальный хэш: по скорости ответа
    нельзя понять, зарегистрирован ли номер."""
    global _dummy_hash
    if _dummy_hash is None:
        _dummy_hash = await hash_password_async("autoslot-dummy-password")
    await verify_password_async(password, _dummy_hash)
