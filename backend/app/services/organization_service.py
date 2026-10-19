import logging
import uuid
from datetime import datetime, time, timedelta, timezone
from typing import Literal

from sqlalchemy import case, delete, func, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import Conflict, NotFound, ReservedSlug, SlugAlreadyExists
from app.core.regions import DEFAULT_CURRENCY, DEFAULT_TIMEZONE
from app.core.slug import RESERVED_SLUGS
from app.models import ACTIVE_STATUSES, Booking, Company, Invite, Organization, ScheduleRule, User, WorkBay
from app.models.organization import hash_bind_token, new_bind_token
from app.schemas.superadmin import OrganizationDeletionImpact, OrganizationPatch

log = logging.getLogger(__name__)

# Срок жизни ссылки привязки Telegram: дольше неделя держать открытую ссылку у владельца незачем
BIND_TOKEN_TTL = timedelta(days=7)


async def get_by_slug(session: AsyncSession, slug: str) -> Organization:
    org = await session.scalar(select(Organization).where(Organization.slug == slug))
    if org is None:
        raise NotFound("СТО не найдено")
    return org


async def get_public_by_slug(session: AsyncSession, slug: str) -> Organization:
    """СТО для клиентского виджета: отключённое неотличимо от несуществующего."""
    org = await get_by_slug(session, slug)
    if not org.is_active:
        raise NotFound("СТО не найдено")
    return org


def ensure_slug_allowed(slug: str) -> None:
    if slug in RESERVED_SLUGS:
        raise ReservedSlug(f"Адрес «{slug}» зарезервирован для служебных страниц. Выберите другой")


async def lock_slug_namespace(session: AsyncSession) -> None:
    """Адреса СТО и сетей делят один путь /b/<slug>, а UNIQUE на две таблицы не поставить:
    проверку «свободен ли адрес» и запись под этой блокировкой выполняет один запрос за раз."""
    await session.execute(text("SELECT pg_advisory_xact_lock(hashtext('autoslot:slugs'))"))


async def ensure_slug_free(
    session: AsyncSession,
    slug: str,
    *,
    exclude_org_id: uuid.UUID | None = None,
    exclude_company_id: uuid.UUID | None = None,
) -> None:
    """Адрес не занят ни СТО, ни сетью (кроме исключённых — для правки самого себя)."""
    org_q = select(Organization.id).where(Organization.slug == slug)
    if exclude_org_id is not None:
        org_q = org_q.where(Organization.id != exclude_org_id)
    if await session.scalar(org_q) is not None:
        raise SlugAlreadyExists("Такой адрес уже занят другим СТО")
    company_q = select(Company.id).where(Company.slug == slug)
    if exclude_company_id is not None:
        company_q = company_q.where(Company.id != exclude_company_id)
    if await session.scalar(company_q) is not None:
        raise SlugAlreadyExists("Такой адрес уже занят сетью СТО")


async def get_company(session: AsyncSession, company_id: uuid.UUID) -> Company:
    company = await session.get(Company, company_id)
    if company is None:
        raise NotFound("Сеть не найдена")
    return company


async def ensure_timezone_change_allowed(
    session: AsyncSession, org: Organization, *, now: datetime | None = None
) -> None:
    """Записи хранятся в UTC, а график — в местных часах: со сменой пояса визиты клиентов сдвинулись бы."""
    upcoming = await session.scalar(
        select(func.count())
        .select_from(Booking)
        .where(
            Booking.organization_id == org.id,
            Booking.status.in_(ACTIVE_STATUSES),
            Booking.end_time > (now or datetime.now(timezone.utc)),
        )
    )
    if upcoming:
        raise Conflict(
            f"Нельзя сменить часовой пояс: есть активные будущие записи ({upcoming}). "
            "Отмените или завершите их, затем повторите"
        )


async def update_organization(
    session: AsyncSession, org: Organization, data: OrganizationPatch, *, now: datetime | None = None
) -> Organization:
    """Правка СТО суперадмином. Брони привязаны к organization_id, поэтому смена slug их не затрагивает:
    токены управления продолжают работать, но уже под новым адресом."""
    changes = data.model_dump(exclude_unset=True)

    new_slug = changes.get("slug")
    if new_slug is not None and new_slug != org.slug:
        ensure_slug_allowed(new_slug)
        await lock_slug_namespace(session)
        await ensure_slug_free(session, new_slug, exclude_org_id=org.id)
    if changes.get("timezone", org.timezone) != org.timezone:
        await ensure_timezone_change_allowed(session, org, now=now)
    if changes.get("company_id") is not None:
        await get_company(session, changes["company_id"])

    for field, value in changes.items():
        setattr(org, field, value)
    try:
        await session.flush()
    except IntegrityError:  # параллельный запрос успел занять slug между проверкой и записью
        await session.rollback()
        raise SlugAlreadyExists("Такой адрес уже занят другим СТО") from None
    if "company_id" in changes:
        # Сотрудники конкретного СТО следуют за ним; владельцы всей сети (organization_id NULL) не затрагиваются
        await session.execute(
            update(User).where(User.organization_id == org.id).values(company_id=org.company_id)
        )
        await session.flush()
    return org


async def load_images(session: AsyncSession, org: Organization) -> Organization:
    """Догружает logo_url/banner_url: колонки deferred, а ленивой загрузки в async-сессии нет."""
    await session.refresh(org, attribute_names=["logo_url", "banner_url"])
    return org


ImageKind = Literal["logo", "banner"]


async def public_image_urls(session: AsyncSession, org: Organization) -> tuple[str | None, str | None]:
    """Ссылки (логотип, баннер) для страницы записи. Загруженная картинка (есть хэш) — адрес эндпоинта
    /public/{slug}/<kind>?v=<хэш>, внешняя https-ссылка (старые данные) — как есть. base64 из БД не читается:
    колонка выбирается только у строк без хэша, а там либо NULL, либо короткий https-адрес."""
    logo_external, banner_external = (
        await session.execute(
            select(
                case((Organization.logo_hash.is_(None), Organization.logo_url)),
                case((Organization.banner_hash.is_(None), Organization.banner_url)),
            ).where(Organization.id == org.id)
        )
    ).one()

    def url(kind: ImageKind, digest: str | None, external: str | None) -> str | None:
        return f"/api/v1/public/{org.slug}/{kind}?v={digest}" if digest else external

    return url("logo", org.logo_hash, logo_external), url("banner", org.banner_hash, banner_external)


async def load_image(session: AsyncSession, org: Organization, kind: ImageKind) -> str | None:
    """Содержимое одного поля картинки (data-URL, https-ссылка или None) — только для отдачи файлом."""
    column = Organization.logo_url if kind == "logo" else Organization.banner_url
    return await session.scalar(select(column).where(Organization.id == org.id))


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


def issue_bind_token(org: Organization, *, now: datetime | None = None) -> str:
    """Выпускает новый токен привязки (старый перестаёт работать). Открытый токен возвращается один раз:
    в БД остаются SHA-256 и срок жизни. Не коммитит."""
    token = new_bind_token()
    org.telegram_bind_token_hash = hash_bind_token(token)
    org.telegram_bind_token_expires_at = (now or datetime.now(timezone.utc)) + BIND_TOKEN_TTL
    return token


def bind_link_active(org: Organization, *, now: datetime | None = None) -> bool:
    expires = org.telegram_bind_token_expires_at
    return org.telegram_bind_token_hash is not None and expires is not None and expires > (now or datetime.now(timezone.utc))


async def bind_chat(
    session: AsyncSession, token: str, chat_id: int, *, owner_id: int | None = None
) -> Organization:
    """Привязать Telegram-чат к СТО по одноразовому токену.

    СТО ищется по SHA-256 токена, просроченный токен не принимается. После привязки токен гасится,
    чтобы утёкшая ссылка не позволила перехватить уведомления: новую выпускает суперадмин.
    Если этот чат уже был привязан к другому СТО — он отвязывается от него.
    owner_id — пользователь, привязавший ГРУППУ: ему открывается /login в личке (для привязки в личке — None).
    """
    org = await session.scalar(
        select(Organization)
        .where(
            Organization.telegram_bind_token_hash == hash_bind_token(token),
            Organization.telegram_bind_token_expires_at > datetime.now(timezone.utc),
        )
        .with_for_update()
    )
    if org is None:
        raise NotFound("Ссылка привязки недействительна, просрочена или уже использована")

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
    org.telegram_bind_token_hash = None
    org.telegram_bind_token_expires_at = None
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
    company_id: uuid.UUID | None = None,
) -> Organization:
    """Новое СТО с минимальной настройкой, чтобы владельцу оставалось только завести прайс:
    пост «Пост 1» и график Пн–Сб 09:00–18:00, воскресенье выходной. Услуг нет.
    """
    ensure_slug_allowed(slug)
    await lock_slug_namespace(session)
    if await session.scalar(select(Organization.id).where(Organization.slug == slug)) is not None:
        raise Conflict("СТО с таким slug уже существует")
    if await session.scalar(select(Company.id).where(Company.slug == slug)) is not None:
        raise Conflict("Адрес уже занят сетью СТО")
    if company_id is not None:
        await get_company(session, company_id)

    org = Organization(
        name=name, slug=slug, phone=phone, address=address, city=city, currency=currency, timezone=timezone,
        company_id=company_id,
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


async def deletion_impact(session: AsyncSession, org: Organization) -> OrganizationDeletionImpact:
    """Сколько данных исчезнет вместе с СТО (для окна подтверждения)."""
    now = datetime.now(timezone.utc)
    total, upcoming = (
        await session.execute(
            select(
                func.count(),
                func.count().filter(Booking.status.in_(ACTIVE_STATUSES), Booking.end_time > now),
            ).where(Booking.organization_id == org.id)
        )
    ).one()
    staff = await session.scalar(select(func.count()).select_from(User).where(User.organization_id == org.id))
    invites = await session.scalar(
        select(func.count()).select_from(Invite).where(Invite.organization_id == org.id, Invite.used_at.is_(None))
    )
    return OrganizationDeletionImpact(
        bookings_total=total, bookings_upcoming_active=upcoming, staff=staff or 0, invites=invites or 0
    )


async def delete_organization(session: AsyncSession, org: Organization) -> None:
    """Жёсткое удаление СТО. Записи, посты, услуги, график и токены входа уходят каскадом БД; сотрудников
    и приглашения этого СТО каскад не покрывает (FK без ON DELETE) — их удаляем явно. Владельцы всей сети
    (organization_id IS NULL) остаются. Освобождаются slug, Telegram-чат и телефоны сотрудников."""
    impact = await deletion_impact(session, org)
    staff_ids = select(User.id).where(User.organization_id == org.id)
    await session.execute(delete(Invite).where(Invite.organization_id == org.id))
    await session.execute(delete(Invite).where(Invite.user_id.in_(staff_ids)))
    await session.execute(delete(User).where(User.organization_id == org.id))
    await session.execute(delete(Organization).where(Organization.id == org.id))
    await session.flush()
    session.expunge_all()
    log.warning(
        "Superadmin deleted organization: id=%s slug=%s bookings=%s (upcoming active %s) staff=%s invites=%s",
        org.id, org.slug, impact.bookings_total, impact.bookings_upcoming_active, impact.staff, impact.invites,
    )
