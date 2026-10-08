"""JWT-сессии админки и хеширование magic-токенов."""

import hashlib
import hmac
import secrets
import uuid
from datetime import datetime, timedelta, timezone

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


def create_access_token(organization_id: uuid.UUID, now: datetime | None = None) -> tuple[str, int]:
    """Возвращает (jwt, expires_in_seconds)."""
    now = now or datetime.now(timezone.utc)
    ttl = timedelta(hours=get_settings().admin_session_hours)
    payload = {"sub": str(organization_id), "aud": AUDIENCE, "iat": now, "exp": now + ttl}
    return jwt.encode(payload, _secret(), algorithm=ALGORITHM), int(ttl.total_seconds())


def decode_access_token(token: str) -> uuid.UUID:
    """organization_id из токена; любая проблема с токеном — Unauthorized."""
    try:
        payload = jwt.decode(
            token, _secret(), algorithms=[ALGORITHM], audience=AUDIENCE, options={"require": ["exp", "sub"]}
        )
        return uuid.UUID(payload["sub"])
    except (jwt.PyJWTError, ValueError, KeyError) as exc:
        raise Unauthorized("Сессия недействительна или истекла") from exc
