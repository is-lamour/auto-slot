from datetime import time

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import Conflict, NotFound
from app.core.regions import DEFAULT_CURRENCY, DEFAULT_TIMEZONE
from app.models import Organization, ScheduleRule, WorkBay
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


async def get_for_chat(session: AsyncSession, chat_id: int) -> Organization | None:
    """СТО по чату, из которого пишут боту: привязанный чат либо личный чат владельца группы.

    id личного чата равен id пользователя, а у групп он отрицательный — пересечься они не могут.
    """
    org = await get_by_chat_id(session, chat_id)
    if org is not None:
        return org
    return await session.scalar(select(Organization).where(Organization.owner_telegram_id == chat_id))


async def bind_chat(
    session: AsyncSession, token: str, chat_id: int, *, owner_id: int | None = None
) -> Organization:
    """Привязать Telegram-чат к СТО по одноразовому токену.

    Токен после использования ротируется, чтобы утёкшая ссылка не позволила перехватить уведомления.
    Если этот чат уже был привязан к другому СТО — он отвязывается от него.
    owner_id — пользователь, привязавший ГРУППУ: ему открывается /login в личке (для привязки в личке — None).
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

    if owner_id is not None:
        # owner_telegram_id уникален: один человек — один владелец одного СТО (как и один чат — одно СТО)
        other = await session.scalar(
            select(Organization).where(Organization.owner_telegram_id == owner_id, Organization.id != org.id)
        )
        if other is not None:
            other.owner_telegram_id = None
            await session.flush()

    org.telegram_chat_id = chat_id
    org.owner_telegram_id = owner_id
    org.telegram_bind_token = new_bind_token()
    await session.flush()
    return org


async def migrate_chat(session: AsyncSession, old_chat_id: int, new_chat_id: int) -> Organization | None:
    """Группа стала супергруппой (id изменился): переносим привязку, иначе карточки перестанут приходить."""
    org = await get_by_chat_id(session, old_chat_id)
    if org is None:
        return None
    org.telegram_chat_id = new_chat_id
    await session.flush()
    return org


async def create_organization(
    session: AsyncSession,
    *,
    name: str,
    slug: str,
    phone: str,
    address: str,
    city: str,
    currency: str = DEFAULT_CURRENCY,
    timezone: str = DEFAULT_TIMEZONE,
) -> Organization:
    """Новое СТО с минимальной настройкой, чтобы владельцу оставалось только завести прайс:
    пост «Пост 1» и график Пн–Сб 09:00–18:00, воскресенье выходной. Услуг нет.
    """
    if await session.scalar(select(Organization.id).where(Organization.slug == slug)) is not None:
        raise Conflict("СТО с таким slug уже существует")

    org = Organization(
        name=name, slug=slug, phone=phone, address=address, city=city, currency=currency, timezone=timezone
    )
    session.add(org)
    try:
        await session.flush()
    except IntegrityError:  # параллельный запрос успел занять slug
        await session.rollback()
        raise Conflict("СТО с таким slug уже существует") from None

    session.add(WorkBay(organization_id=org.id, name="Пост 1", sort_order=0))
    for dow in range(6):
        session.add(ScheduleRule(organization_id=org.id, day_of_week=dow, start_time=time(9), end_time=time(18)))
    session.add(ScheduleRule(organization_id=org.id, day_of_week=6, start_time=time(0), end_time=time(0), is_day_off=True))
    await session.flush()
    return org
