from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import Unauthorized
from app.core.security import hash_token, new_magic_token
from app.models import AdminLoginToken, Organization

INVALID_LINK = "Ссылка входа недействительна или устарела. Отправьте боту /login ещё раз"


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
