"""Публичное демо-СТО: пользователи «Демо-владелец» / «Демо-мастер», демо-записи и вход с лендинга.

Пользователей создаёт только сид (`python -m app.scripts.seed --profile demo`): публичный эндпоинт в БД аккаунты не пишет.
Пароль у них случайный и нигде не хранится, так что войти можно только через `POST /public/demo-login`.
Права демо-сессии ограничены в `api/deps.py` (claim `demo`): настройки менять нельзя, телефоны клиентов скрыты.
"""

import logging
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import delete, select
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import now_utc
from app.core.config import get_settings
from app.core.errors import DomainError, NotFound
from app.core.permissions import BOOKINGS_CANCEL, BOOKINGS_READ, BOOKINGS_WRITE
from app.core.security import hash_password
from app.models import (
    Booking,
    BookingSource,
    BookingStatus,
    Organization,
    Service,
    User,
    UserRole,
    WorkBay,
)
from app.services import auth_service

log = logging.getLogger(__name__)

# Телефоны демо-сотрудников и демо-записей начинаются с одного префикса: он не бывает у настоящих номеров
# (код оператора 000), по нему демо-записи отличаются от записей посетителей, пришедших через виджет.
DEMO_PHONE_PREFIX = "+7000000"
# Заявки в «Ожидает» не должны сами уходить в статус по таймеру: у демо-СТО он максимальный (сутки рабочего времени)
DEMO_PENDING_TIMEOUT_MINUTES = 1_440
# Записи демо-СТО (и шаблонные, и посетителей с лендинга) живут не дольше этого срока с момента создания
DEMO_BOOKING_MAX_AGE = timedelta(hours=2)


class DemoUnavailable(DomainError):
    """Демо-СТО не засеяно (нет станции или пользователей): сид с профилем demo ещё не запускали."""

    status_code = 503
    code = "demo_unavailable"


@dataclass(frozen=True)
class DemoUserSpec:
    phone: str
    full_name: str
    role: UserRole
    title: str
    permissions: tuple[str, ...]


DEMO_USERS: dict[str, DemoUserSpec] = {
    "owner": DemoUserSpec("+70000000001", "Демо-владелец", UserRole.OWNER, "Владелец", ()),
    "master": DemoUserSpec(
        "+70000000002", "Демо-мастер", UserRole.MASTER, "Мастер", (BOOKINGS_READ, BOOKINGS_WRITE, BOOKINGS_CANCEL)
    ),
}


@dataclass(frozen=True)
class DemoBookingSpec:
    hour: int
    minute: int
    service_idx: int
    bay_idx: int
    status: BookingStatus
    client: str
    car: str
    plate: str


_P, _C, _D = BookingStatus.PENDING, BookingStatus.CONFIRMED, BookingStatus.COMPLETED

# «В работе» = confirmed (подтверждена и идёт по графику), «Ожидает» = pending, «Завершено» = completed
DEMO_DAYS: tuple[tuple[DemoBookingSpec, ...], ...] = (
    (  # сегодня
        DemoBookingSpec(9, 0, 1, 2, _D, "Асхат Н.", "Toyota Camry 70", "123ABC02"),
        DemoBookingSpec(10, 30, 0, 0, _C, "Марат С.", "Hyundai Elantra", "456DEF02"),
        DemoBookingSpec(12, 0, 2, 1, _C, "Динара К.", "Kia Sportage", "789GHI05"),
        DemoBookingSpec(15, 0, 0, 0, _P, "Ерлан Б.", "Lexus RX 350", "321JKL02"),
        DemoBookingSpec(17, 30, 3, 1, _P, "Айгерим Т.", "Chevrolet Cobalt", "654MNO09"),
    ),
    (  # завтра
        DemoBookingSpec(9, 30, 0, 0, _C, "Тимур А.", "Toyota Land Cruiser 200", "111PQR02"),
        DemoBookingSpec(11, 0, 2, 1, _P, "Сауле М.", "Mazda CX-5", "222STU02"),
        DemoBookingSpec(14, 0, 1, 2, _P, "Нурлан Е.", "Volkswagen Polo", "333VWX01"),
        DemoBookingSpec(16, 30, 3, 0, _C, "Жанна Р.", "Skoda Octavia", "444YZA02"),
    ),
)


async def demo_org(session: AsyncSession) -> Organization | None:
    slug = get_settings().demo_org_slug
    org = await session.scalar(select(Organization).where(Organization.slug == slug))
    return org if org is not None and org.is_active else None


async def purge_stale_demo_bookings(
    session: AsyncSession, org: Organization, *, now: datetime | None = None, max_age: timedelta = DEMO_BOOKING_MAX_AGE
) -> int:
    """Удаляет записи демо-СТО старше max_age (по created_at): тестовые записи посетителей лендинга не копятся.

    Строго в пределах переданного СТО — чужие организации не затрагиваются. Шаблонные демо-записи
    тоже удаляются и возвращаются при следующем входе (ensure_demo_bookings). Не коммитит; возвращает число удалённых.
    """
    # Настоящее время, а не core.clock: created_at ставит БД по своим часам, и с остановленным «сейчас» в будущем
    # очистка удалила бы только что созданные записи
    cutoff = (now or datetime.now(UTC)) - max_age
    result = await session.execute(
        delete(Booking).where(Booking.organization_id == org.id, Booking.created_at < cutoff)
    )
    return result.rowcount or 0


async def ensure_demo_users(session: AsyncSession, org: Organization) -> dict[str, User]:
    """Создаёт недостающих демо-сотрудников СТО (идемпотентно). Не коммитит."""
    users: dict[str, User] = {}
    for key, spec in DEMO_USERS.items():
        user = await session.scalar(select(User).where(User.phone == spec.phone))
        if user is None:
            user = User(
                phone=spec.phone,
                password_hash=hash_password(secrets.token_urlsafe(32)),  # никто не знает: вход только по демо-ссылке
                full_name=spec.full_name,
                organization_id=org.id,
                role=spec.role,
                title=spec.title,
                permissions=list(spec.permissions),
            )
            session.add(user)
        users[key] = user
    org.pending_timeout_minutes = max(org.pending_timeout_minutes, DEMO_PENDING_TIMEOUT_MINUTES)
    await session.flush()
    return users


async def ensure_demo_bookings(session: AsyncSession, org: Organization, *, now: datetime | None = None) -> int:
    """Докладывает демо-записи на сегодня и завтра (по шаблону DEMO_DAYS). Идемпотентно и без дублей:

    - слот шаблона уже занят демо-записью (в любом статусе) — пропускается;
    - если посетители обработали все записи дня (нет ни «Ожидает», ни «В работе») — день пересоздаётся заново;
    - записи посетителей (с настоящими телефонами) не трогаются; пересечение по посту пропускает запись.
    Не коммитит. Возвращает число созданных записей.
    """
    now = now or now_utc()  # «сегодня» демо-записей — по часам предметной области (DEV_FIXED_NOW в dev)
    tz = ZoneInfo(org.timezone)
    services = list(
        await session.scalars(
            select(Service).where(Service.organization_id == org.id, Service.is_active.is_(True)).order_by(Service.name)
        )
    )
    bays = list(
        await session.scalars(
            select(WorkBay)
            .where(WorkBay.organization_id == org.id, WorkBay.is_active.is_(True))
            .order_by(WorkBay.sort_order, WorkBay.name)
        )
    )
    if not services or not bays:
        return 0

    today = now.astimezone(tz).date()
    created = 0
    for offset, day_specs in enumerate(DEMO_DAYS):
        day = today + timedelta(days=offset)
        day_start = datetime.combine(day, time(0), tzinfo=tz).astimezone(UTC)
        day_end = day_start + timedelta(days=1)
        demo = list(
            await session.scalars(
                select(Booking).where(
                    Booking.organization_id == org.id,
                    Booking.client_phone.like(f"{DEMO_PHONE_PREFIX}%"),
                    Booking.start_time >= day_start,
                    Booking.start_time < day_end,
                )
            )
        )
        if demo and not any(b.status in (BookingStatus.PENDING, BookingStatus.CONFIRMED) for b in demo):
            await session.execute(delete(Booking).where(Booking.id.in_([b.id for b in demo])))
            demo = []
        taken = {(b.start_time, b.work_bay_id) for b in demo}

        for i, spec in enumerate(day_specs):
            service = services[spec.service_idx % len(services)]
            bay = bays[spec.bay_idx % len(bays)]
            start = datetime.combine(day, time(spec.hour, spec.minute), tzinfo=tz).astimezone(UTC)
            if (start, bay.id) in taken:
                continue
            booking = Booking(
                organization_id=org.id,
                work_bay_id=bay.id,
                service_id=service.id,
                client_name=spec.client,
                client_phone=f"{DEMO_PHONE_PREFIX}{offset}{i:03d}",  # 12 знаков, как +7 и 10 цифр
                car_brand_model=spec.car,
                car_plate=spec.plate,
                service_name=service.name,
                price=service.price,
                currency=org.currency,
                duration_min=service.duration_minutes,
                start_time=start,
                end_time=start + timedelta(minutes=service.duration_minutes),
                status=spec.status,
                # MANUAL_ADMIN: фоновый дослат уведомлений берёт только записи из виджета, в Telegram демо-записи не уходят
                source=BookingSource.MANUAL_ADMIN,
                notified_at=now,
            )
            try:
                async with session.begin_nested():
                    session.add(booking)
                    await session.flush()
            except DBAPIError:  # пост в это время занят записью посетителя: демо-запись просто пропускаем
                continue
            created += 1
    return created


async def demo_login(session: AsyncSession, role: str) -> tuple[str, int]:
    """Выдаёт одноразовую ссылку в демо-кабинет. Возвращает (путь входа, срок жизни ссылки в минутах)."""
    settings = get_settings()
    if not settings.demo_login_enabled:
        raise NotFound("Не найдено")  # на проде без флага эндпоинт выглядит как несуществующий
    spec = DEMO_USERS[role]
    org = await demo_org(session)
    user = (
        await session.scalar(
            select(User).where(User.phone == spec.phone, User.organization_id == org.id)
        )
        if org is not None
        else None
    )
    if org is None or user is None or not user.is_active or not await auth_service.user_can_login(session, user):
        log.warning("Demo login unavailable: org=%s role=%s (run the seed with --profile demo)", settings.demo_org_slug, role)
        raise DemoUnavailable("Демо-кабинет временно недоступен")
    await purge_stale_demo_bookings(session, org)
    await ensure_demo_bookings(session, org)
    ttl = settings.demo_link_ttl_minutes
    token = await auth_service.issue_demo_token(session, user, ttl_minutes=ttl)
    await session.commit()
    return f"/admin/auth?token={token}", ttl
