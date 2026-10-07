from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFound
from app.models import Organization
from app.models.organization import new_bind_token


async def get_by_slug(session: AsyncSession, slug: str) -> Organization:
    org = await session.scalar(select(Organization).where(Organization.slug == slug))
    if org is None:
        raise NotFound("СТО не найдено")
    return org


async def load_images(session: AsyncSession, org: Organization) -> Organization:
    """Догружает logo_url/banner_url: колонки deferred, а ленивой загрузки в async-сессии нет."""
    await session.refresh(org, attribute_names=["logo_url", "banner_url"])
    return org


async def get_by_chat_id(session: AsyncSession, chat_id: int) -> Organization | None:
    return await session.scalar(select(Organization).where(Organization.telegram_chat_id == chat_id))


async def bind_chat(session: AsyncSession, token: str, chat_id: int) -> Organization:
    """Привязать Telegram-чат к СТО по одноразовому токену.

    Токен после использования ротируется, чтобы утёкшая ссылка не позволила перехватить уведомления.
    Если этот чат уже был привязан к другому СТО — он отвязывается от него.
    """
    org = await session.scalar(
        select(Organization).where(Organization.telegram_bind_token == token).with_for_update()
    )
    if org is None:
        raise NotFound("Ссылка привязки недействительна или уже использована")

    previous = await get_by_chat_id(session, chat_id)
    if previous is not None and previous.id != org.id:
        previous.telegram_chat_id = None
        await session.flush()

    org.telegram_chat_id = chat_id
    org.telegram_bind_token = new_bind_token()
    await session.flush()
    return org
