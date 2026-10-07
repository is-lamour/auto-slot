"""Настройка СТО из админки: посты, услуги, профиль, расписание.

Каждая функция принимает уже аутентифицированное СТО и трогает только его строки;
чужой id всегда даёт NotFound.
"""

import uuid
from datetime import date, datetime, time, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import BayHasActiveBookings, Conflict, InvalidRequest, NotFound
from app.models import (
    ACTIVE_STATUSES,
    Booking,
    Organization,
    ScheduleException,
    ScheduleRule,
    Service,
    WorkBay,
)
from app.schemas.admin_config import (
    BayCreate,
    BayUpdate,
    DaySchedule,
    ExceptionCreate,
    OrganizationUpdate,
    ScheduleUpdate,
    ServiceCreate,
    ServiceUpdate,
    TimeWindow,
)

# ─────────────────────────────── посты ───────────────────────────────


async def list_bays(session: AsyncSession, org: Organization) -> list[WorkBay]:
    result = await session.scalars(
        select(WorkBay)
        .where(WorkBay.organization_id == org.id)
        .order_by(WorkBay.is_active.desc(), WorkBay.sort_order, WorkBay.name, WorkBay.id)
    )
    return list(result)


async def create_bay(session: AsyncSession, org: Organization, data: BayCreate) -> WorkBay:
    sort_order = data.sort_order
    if sort_order is None:
        current_max = await session.scalar(
            select(func.max(WorkBay.sort_order)).where(WorkBay.organization_id == org.id)
        )
        sort_order = 0 if current_max is None else current_max + 1
    bay = WorkBay(organization_id=org.id, name=data.name, sort_order=sort_order)
    session.add(bay)
    await session.flush()
    return bay


async def update_bay(
    session: AsyncSession, org: Organization, bay_id: uuid.UUID, data: BayUpdate, *, now: datetime | None = None
) -> WorkBay:
    # FOR UPDATE: параллельная вставка записи на этот пост держит KEY SHARE (FK) и сначала завершится,
    # так что проверка ниже увидит её
    bay = await session.scalar(
        select(WorkBay).where(WorkBay.id == bay_id, WorkBay.organization_id == org.id).with_for_update()
    )
    if bay is None:
        raise NotFound("Пост не найден")

    changes = data.model_dump(exclude_unset=True)
    if changes.get("is_active") is False and bay.is_active:
        now = now or datetime.now(timezone.utc)
        upcoming = await session.scalar(
            select(func.count())
            .select_from(Booking)
            .where(
                Booking.work_bay_id == bay.id,
                Booking.status.in_(ACTIVE_STATUSES),
                Booking.end_time > now,
            )
        )
        if upcoming:
            raise BayHasActiveBookings(
                f"На посту «{bay.name}» есть активные записи ({upcoming}). "
                "Отмените или завершите их, затем отключите пост"
            )
    for field, value in changes.items():
        setattr(bay, field, value)
    await session.flush()
    return bay


# ─────────────────────────────── услуги ───────────────────────────────


async def list_services(session: AsyncSession, org: Organization) -> list[Service]:
    result = await session.scalars(
        select(Service)
        .where(Service.organization_id == org.id)
        .order_by(Service.is_active.desc(), Service.price, Service.name, Service.id)
    )
    return list(result)


async def create_service(session: AsyncSession, org: Organization, data: ServiceCreate) -> Service:
    service = Service(organization_id=org.id, **data.model_dump())
    session.add(service)
    await session.flush()
    return service


async def update_service(
    session: AsyncSession, org: Organization, service_id: uuid.UUID, data: ServiceUpdate
) -> Service:
    service = await session.scalar(
        select(Service).where(Service.id == service_id, Service.organization_id == org.id)
    )
    if service is None:
        raise NotFound("Услуга не найдена")
    # Существующие записи хранят собственные start/end — смена длительности их не сдвигает
    for field, value in data.model_dump(exclude_unset=True).items():
        setattr(service, field, value)
    await session.flush()
    return service


# ─────────────────────────────── организация ───────────────────────────────

_THEME_COLUMNS = {
    "brand": "theme_brand",
    "radius": "theme_radius",
    "logo_url": "logo_url",
    "banner_url": "banner_url",
}


async def update_organization(
    session: AsyncSession, org: Organization, data: OrganizationUpdate, *, now: datetime | None = None
) -> Organization:
    changes = data.model_dump(exclude_unset=True, exclude={"theme"})
    if changes.get("timezone", org.timezone) != org.timezone:
        # Записи хранятся в UTC, а график — в местных часах: со сменой пояса визиты клиентов сдвинулись бы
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
    for field, value in changes.items():
        setattr(org, field, value)
    if data.theme is not None:
        for field, value in data.theme.model_dump(exclude_unset=True).items():
            setattr(org, _THEME_COLUMNS[field], value)
    await session.flush()
    return org


# ─────────────────────────────── расписание ───────────────────────────────


def _today(org: Organization, now: datetime | None) -> date:
    return (now or datetime.now(timezone.utc)).astimezone(ZoneInfo(org.timezone)).date()


async def get_week(session: AsyncSession, org: Organization) -> list[DaySchedule]:
    rules = await session.scalars(
        select(ScheduleRule)
        .where(ScheduleRule.organization_id == org.id)
        .order_by(ScheduleRule.day_of_week, ScheduleRule.start_time)
    )
    by_day: dict[int, list[ScheduleRule]] = {d: [] for d in range(7)}
    for rule in rules:
        by_day[rule.day_of_week].append(rule)

    week = []
    for dow in range(7):
        rows = by_day[dow]
        # Та же семантика, что в слотах: нет строк или есть строка-выходной → день выходной
        if not rows or any(r.is_day_off for r in rows):
            week.append(DaySchedule(day_of_week=dow, is_day_off=True))
        else:
            week.append(
                DaySchedule(
                    day_of_week=dow, windows=[TimeWindow(start=r.start_time, end=r.end_time) for r in rows]
                )
            )
    return week


async def replace_week(session: AsyncSession, org: Organization, data: ScheduleUpdate) -> list[DaySchedule]:
    """Атомарно заменяет недельный график: либо вся неделя, либо ничего (одна транзакция)."""
    await session.execute(delete(ScheduleRule).where(ScheduleRule.organization_id == org.id))
    for day in data.days:
        if day.is_day_off:
            # Соглашение схемы: выходной = строка is_day_off с нулевым окном
            session.add(
                ScheduleRule(
                    organization_id=org.id, day_of_week=day.day_of_week,
                    start_time=time(0), end_time=time(0), is_day_off=True,
                )
            )
            continue
        for w in day.windows:
            session.add(
                ScheduleRule(
                    organization_id=org.id, day_of_week=day.day_of_week, start_time=w.start, end_time=w.end
                )
            )
    await session.flush()
    return data.days


async def list_exceptions(
    session: AsyncSession, org: Organization, *, now: datetime | None = None
) -> list[ScheduleException]:
    result = await session.scalars(
        select(ScheduleException)
        .where(ScheduleException.organization_id == org.id, ScheduleException.date >= _today(org, now))
        .order_by(ScheduleException.date)
    )
    return list(result)


async def create_exception(
    session: AsyncSession, org: Organization, data: ExceptionCreate, *, now: datetime | None = None
) -> ScheduleException:
    if data.date < _today(org, now):
        raise InvalidRequest("Нельзя добавить исключение на прошедшую дату")
    exception = ScheduleException(
        organization_id=org.id,
        date=data.date,
        reason=data.reason,
        is_day_off=data.is_day_off,
        start_time=data.start_time,
        end_time=data.end_time,
    )
    try:
        async with session.begin_nested():
            session.add(exception)
            await session.flush()
    except IntegrityError as exc:  # unique (organization_id, date)
        raise Conflict("На эту дату исключение уже есть. Удалите его и создайте заново") from exc
    return exception


async def delete_exception(session: AsyncSession, org: Organization, exception_id: uuid.UUID) -> None:
    exception = await session.scalar(
        select(ScheduleException).where(
            ScheduleException.id == exception_id, ScheduleException.organization_id == org.id
        )
    )
    if exception is None:
        raise NotFound("Исключение не найдено")
    await session.delete(exception)
    await session.flush()
