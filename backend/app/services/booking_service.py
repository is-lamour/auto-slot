import uuid
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import func, literal_column, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import (
    DuplicateBooking,
    Forbidden,
    InvalidRequest,
    InvalidTransition,
    NotFound,
    SlotUnavailable,
    TooManyBookings,
)
from app.core.security import hash_token, new_manage_token
from app.models import (
    ACTIVE_STATUSES,
    Booking,
    BookingSource,
    BookingStatus,
    Organization,
    ScheduleException,
    ScheduleRule,
    Service,
    WorkBay,
)
from app.services import slots as slotmath

UTC = timezone.utc

# Защита от спама слотов: активных будущих записей на один телефон в одном СТО
MAX_ACTIVE_BOOKINGS_PER_PHONE = 3

# Разрешённые переходы статусов
ALLOWED_TRANSITIONS: dict[BookingStatus, set[BookingStatus]] = {
    BookingStatus.PENDING: {BookingStatus.CONFIRMED, BookingStatus.REJECTED, BookingStatus.CANCELLED},
    BookingStatus.CONFIRMED: {BookingStatus.COMPLETED, BookingStatus.CANCELLED},
}


def _now() -> datetime:
    return datetime.now(UTC)


def is_exclusion_violation(exc: IntegrityError) -> bool:
    """SQLSTATE 23P01 — сработал EXCLUDE-констрейнт (пересечение записей на посту)."""
    orig = exc.orig
    for candidate in (orig, getattr(orig, "__cause__", None)):
        code = getattr(candidate, "sqlstate", None) or getattr(candidate, "pgcode", None)
        if code:
            return code == "23P01"
    return False


# ─────────────────────────── чтение: услуги и слоты ───────────────────────────


async def get_active_services(session: AsyncSession, org: Organization) -> list[Service]:
    result = await session.scalars(
        select(Service)
        .where(Service.organization_id == org.id, Service.is_active.is_(True))
        .order_by(Service.price, Service.name)
    )
    return list(result)


async def get_active_service(session: AsyncSession, org: Organization, service_id: uuid.UUID) -> Service:
    service = await session.scalar(
        select(Service).where(
            Service.id == service_id, Service.organization_id == org.id, Service.is_active.is_(True)
        )
    )
    if service is None:
        raise NotFound("Услуга не найдена")
    return service


def validate_day(org: Organization, day: date, now: datetime) -> None:
    today = now.astimezone(ZoneInfo(org.timezone)).date()
    if day < today:
        raise InvalidRequest("Нельзя записаться на прошедшую дату")
    if day > today + timedelta(days=get_settings().booking_horizon_days):
        raise InvalidRequest(
            f"Запись открыта не более чем на {get_settings().booking_horizon_days} дней вперёд"
        )


async def _working_windows(session: AsyncSession, org: Organization, day: date) -> list[slotmath.Interval]:
    tz = ZoneInfo(org.timezone)
    exception = await session.scalar(
        select(ScheduleException).where(
            ScheduleException.organization_id == org.id, ScheduleException.date == day
        )
    )
    if exception is not None:
        if exception.is_day_off:
            return []
        # Разовая смена целиком заменяет правила дня недели
        return [slotmath.local_window(day, exception.start_time, exception.end_time, tz)]

    rules = list(
        await session.scalars(
            select(ScheduleRule).where(
                ScheduleRule.organization_id == org.id, ScheduleRule.day_of_week == day.weekday()
            )
        )
    )
    if not rules or any(r.is_day_off for r in rules):
        return []

    return [slotmath.local_window(day, r.start_time, r.end_time, tz) for r in rules]


async def _day_context(
    session: AsyncSession, org: Organization, day: date, *, lock_bays: bool = False
) -> tuple[list[slotmath.Interval], dict[uuid.UUID, WorkBay], dict[uuid.UUID, list[slotmath.Interval]]]:
    windows = await _working_windows(session, org, day)
    if not windows:
        return [], {}, {}

    bays_stmt = (
        select(WorkBay)
        .where(WorkBay.organization_id == org.id, WorkBay.is_active.is_(True))
        .order_by(WorkBay.sort_order, WorkBay.name, WorkBay.id)
    )
    if lock_bays:
        # FOR SHARE: пока идёт создание записи, пост нельзя отключить (admin_service.update_bay берёт
        # FOR UPDATE и дождётся нас), а уже отключённый пост сюда не попадёт — условие is_active перепроверяется
        bays_stmt = bays_stmt.with_for_update(read=True)
    bays = list(await session.scalars(bays_stmt))
    bays_by_id = {b.id: b for b in bays}
    busy: dict[uuid.UUID, list[slotmath.Interval]] = {b.id: [] for b in bays}
    if not bays:
        return windows, bays_by_id, busy

    day_start = min(w[0] for w in windows)
    day_end = max(w[1] for w in windows)
    rows = await session.execute(
        select(Booking.work_bay_id, Booking.start_time, Booking.end_time).where(
            Booking.work_bay_id.in_(busy.keys()),
            Booking.status.in_(ACTIVE_STATUSES),
            Booking.start_time < day_end,
            Booking.end_time > day_start,
        )
    )
    for bay_id, start, end in rows:
        busy[bay_id].append((start, end))
    return windows, bays_by_id, busy


async def _available_starts(
    session: AsyncSession, org: Organization, service: Service, day: date, now: datetime, *, lock_bays: bool = False
) -> tuple[list[datetime], dict[uuid.UUID, WorkBay], dict[uuid.UUID, list[slotmath.Interval]]]:
    windows, bays, busy = await _day_context(session, org, day, lock_bays=lock_bays)
    starts = slotmath.generate_slots(
        windows=windows,
        duration=timedelta(minutes=service.duration_minutes),
        step=timedelta(minutes=org.slot_step_minutes),
        busy=busy,
        earliest=now + timedelta(minutes=org.min_lead_minutes),
    )
    return starts, bays, busy


async def list_slots(
    session: AsyncSession, org: Organization, service: Service, day: date, *, now: datetime | None = None
) -> list[str]:
    now = now or _now()
    validate_day(org, day, now)
    starts, _, _ = await _available_starts(session, org, service, day, now)
    tz = ZoneInfo(org.timezone)
    return [s.astimezone(tz).strftime("%H:%M") for s in starts]


# ─────────────────────────────── создание записи ──────────────────────────────


async def _check_client_limits(
    session: AsyncSession,
    org: Organization,
    client_phone: str,
    start_utc: datetime,
    end_utc: datetime,
    now: datetime,
) -> None:
    """Мягкая защита от дублей и спама слотов по номеру телефона (в пределах СТО).

    Advisory-lock по (СТО, телефон) до конца транзакции: две одновременные заявки с одного
    номера проверяются по очереди, а не обе «видят» пустоту. Блокировка — не ограничение для
    разных клиентов: ключ у каждого номера свой.
    """
    await session.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(f"{org.id}:{client_phone}", 0))))

    base = (
        Booking.organization_id == org.id,
        Booking.client_phone == client_phone,
        Booking.status.in_(ACTIVE_STATUSES),
    )
    overlap = await session.scalar(
        select(Booking.id).where(*base, Booking.start_time < end_utc, Booking.end_time > start_utc).limit(1)
    )
    if overlap is not None:
        raise DuplicateBooking(
            "У вас уже есть активная запись на это время. Выберите другой слот или отмените предыдущую запись"
        )

    upcoming = await session.scalar(select(func.count()).select_from(Booking).where(*base, Booking.end_time > now))
    if upcoming >= MAX_ACTIVE_BOOKINGS_PER_PHONE:
        raise TooManyBookings(
            f"На этот номер уже оформлено {MAX_ACTIVE_BOOKINGS_PER_PHONE} активные записи. "
            "Отмените одну из них или дождитесь визита"
        )


async def create_booking(
    session: AsyncSession,
    org: Organization,
    service: Service,
    *,
    day: date,
    start_at: time,
    client_name: str,
    client_phone: str,
    car_brand_model: str,
    car_plate: str | None = None,
    comment: str | None = None,
    source: BookingSource = BookingSource.CLIENT_WIDGET,
    now: datetime | None = None,
) -> tuple[Booking, str]:
    """Создаёт запись и flush'ит её (commit — на вызывающем). Возвращает (запись, manage_token).

    manage_token — секрет из ссылки на талон; в БД лежит только его хеш, так что показать его
    можно один раз — в ответе на создание.

    Защита от гонок — не блокировками приложения, а констрейнтом ex_bookings_no_overlap:
    пробуем вставить на каждый свободный пост в SAVEPOINT; если параллельная транзакция
    успела занять пост, БД вернёт 23P01 и мы пробуем следующий. Если не осталось постов — 409.
    """
    now = now or _now()
    validate_day(org, day, now)

    starts, bays, busy = await _available_starts(session, org, service, day, now, lock_bays=True)
    tz = ZoneInfo(org.timezone)
    start_utc = datetime.combine(day, start_at, tzinfo=tz).astimezone(UTC)
    if start_utc not in starts:
        raise SlotUnavailable("Это время недоступно. Выберите другое")

    end_utc = start_utc + timedelta(minutes=service.duration_minutes)
    await _check_client_limits(session, org, client_phone, start_utc, end_utc, now)
    candidates = slotmath.free_bays_at(start_utc, end_utc, busy)
    status = BookingStatus.CONFIRMED if org.auto_confirm else BookingStatus.PENDING
    token = new_manage_token()

    for bay_id in candidates:
        booking = Booking(
            organization=org,
            work_bay=bays[bay_id],
            service=service,
            client_name=client_name,
            client_phone=client_phone,
            car_brand_model=car_brand_model,
            car_plate=car_plate,
            comment=comment,
            start_time=start_utc,
            end_time=end_utc,
            status=status,
            source=source,
            manage_token_hash=hash_token(token),
        )
        try:
            async with session.begin_nested():
                session.add(booking)
                await session.flush()
            return booking, token
        except IntegrityError as exc:
            if not is_exclusion_violation(exc):
                raise
            continue  # пост заняли между чтением и вставкой — пробуем следующий

    raise SlotUnavailable("Это время только что заняли. Выберите другое")


async def create_manual_booking(
    session: AsyncSession,
    org: Organization,
    service: Service,
    *,
    day: date,
    start_at: time,
    client_name: str,
    client_phone: str,
    car_brand_model: str,
    car_plate: str | None = None,
    comment: str | None = None,
    work_bay_id: uuid.UUID | None = None,
    now: datetime | None = None,
) -> Booking:
    """Quick Booking: запись, созданная мастером. Сразу confirmed.

    В обход клиентских правил (график работы, min_lead, горизонт): мастер знает, что делает —
    например, клиент уже стоит у ворот. Не обходится только пересечение на посту: его
    по-прежнему гарантирует ex_bookings_no_overlap. Если пост не указан — первый свободный.
    """
    now = now or _now()
    tz = ZoneInfo(org.timezone)
    if day < now.astimezone(tz).date():
        raise InvalidRequest("Нельзя создать запись на прошедшую дату")

    stmt = select(WorkBay).where(WorkBay.organization_id == org.id, WorkBay.is_active.is_(True))
    if work_bay_id is not None:
        stmt = stmt.where(WorkBay.id == work_bay_id)
    # FOR SHARE — см. _day_context: не даём отключить пост посреди создания записи
    stmt = stmt.order_by(WorkBay.sort_order, WorkBay.name, WorkBay.id).with_for_update(read=True)
    bays = list(await session.scalars(stmt))
    if work_bay_id is not None and not bays:
        raise NotFound("Пост не найден")
    if not bays:
        raise SlotUnavailable("У СТО нет активных постов")

    start_utc = datetime.combine(day, start_at, tzinfo=tz).astimezone(UTC)
    end_utc = start_utc + timedelta(minutes=service.duration_minutes)

    for bay in bays:
        booking = Booking(
            organization=org,
            work_bay=bay,
            service=service,
            client_name=client_name,
            client_phone=client_phone,
            car_brand_model=car_brand_model,
            car_plate=car_plate,
            comment=comment,
            start_time=start_utc,
            end_time=end_utc,
            status=BookingStatus.CONFIRMED,
            source=BookingSource.MANUAL_ADMIN,
        )
        try:
            async with session.begin_nested():
                session.add(booking)
                await session.flush()
            return booking
        except IntegrityError as exc:
            if not is_exclusion_violation(exc):
                raise
    raise SlotUnavailable(
        "Выбранный пост занят в это время" if work_bay_id else "На это время нет свободных постов"
    )


async def list_bookings(
    session: AsyncSession,
    org: Organization,
    *,
    from_date: date,
    to_date: date,
    work_bay_id: uuid.UUID | None = None,
    statuses: list[BookingStatus] | None = None,
) -> list[Booking]:
    """Записи СТО с началом в [from_date, to_date] включительно (даты в часовом поясе СТО)."""
    tz = ZoneInfo(org.timezone)
    range_start = datetime.combine(from_date, time.min, tzinfo=tz).astimezone(UTC)
    range_end = datetime.combine(to_date + timedelta(days=1), time.min, tzinfo=tz).astimezone(UTC)
    stmt = select(Booking).where(
        Booking.organization_id == org.id,
        Booking.start_time >= range_start,
        Booking.start_time < range_end,
    )
    if work_bay_id is not None:
        stmt = stmt.where(Booking.work_bay_id == work_bay_id)
    if statuses:
        stmt = stmt.where(Booking.status.in_(statuses))
    return list(await session.scalars(stmt.order_by(Booking.start_time, Booking.id)))


# ───────────────────────────── смена статуса записи ───────────────────────────


async def get_booking(session: AsyncSession, booking_id: uuid.UUID, *, lock: bool = False) -> Booking:
    stmt = select(Booking).where(Booking.id == booking_id)
    if lock:
        stmt = stmt.with_for_update(of=Booking)
    booking = await session.scalar(stmt)
    if booking is None:
        raise NotFound("Запись не найдена")
    return booking


async def transition_booking(
    session: AsyncSession,
    booking_id: uuid.UUID,
    target: BookingStatus,
    *,
    actor_chat_id: int | None = None,
    organization_id: uuid.UUID | None = None,
) -> Booking:
    """Меняет статус под блокировкой строки.

    actor_chat_id — проверка прав из Telegram; organization_id — из админки (чужая запись
    для админа выглядит как несуществующая: 404, а не 403, чтобы не раскрывать её наличие).
    """
    booking = await get_booking(session, booking_id, lock=True)

    if organization_id is not None and booking.organization_id != organization_id:
        raise NotFound("Запись не найдена")
    if actor_chat_id is not None and booking.organization.telegram_chat_id != actor_chat_id:
        raise Forbidden("Нет доступа к этой записи")
    if target not in ALLOWED_TRANSITIONS.get(booking.status, set()):
        raise InvalidTransition(f"Нельзя перевести запись из «{booking.status}» в «{target}»")

    booking.status = target
    await session.flush()
    return booking


async def get_booking_by_token(
    session: AsyncSession, org: Organization, token: str, *, lock: bool = False
) -> Booking:
    """Запись по секрету из ссылки на талон. Чужое СТО и неверный токен неотличимы: 404."""
    stmt = select(Booking).where(
        Booking.manage_token_hash == hash_token(token), Booking.organization_id == org.id
    )
    if lock:
        stmt = stmt.with_for_update(of=Booking)
    booking = await session.scalar(stmt)
    if booking is None:
        raise NotFound("Запись не найдена")
    return booking


async def cancel_by_client(
    session: AsyncSession, org: Organization, token: str, *, now: datetime | None = None
) -> Booking:
    """Клиент отменяет свою запись по ссылке. Пост освобождается: слот считается по активным статусам."""
    now = now or _now()
    booking = await get_booking_by_token(session, org, token, lock=True)
    if BookingStatus.CANCELLED not in ALLOWED_TRANSITIONS.get(booking.status, set()):
        raise InvalidTransition(f"Запись уже нельзя отменить: статус «{booking.status}»")
    if booking.start_time <= now:
        raise InvalidTransition("Запись уже началась. Позвоните в СТО")
    booking.status = BookingStatus.CANCELLED
    await session.flush()
    return booking


async def list_day_bookings(session: AsyncSession, org: Organization, day: date) -> list[Booking]:
    tz = ZoneInfo(org.timezone)
    day_start = datetime.combine(day, time.min, tzinfo=tz).astimezone(UTC)
    day_end = datetime.combine(day + timedelta(days=1), time.min, tzinfo=tz).astimezone(UTC)
    result = await session.scalars(
        select(Booking)
        .where(
            Booking.organization_id == org.id,
            Booking.status.in_(ACTIVE_STATUSES),
            Booking.start_time >= day_start,
            Booking.start_time < day_end,
        )
        .order_by(Booking.start_time)
    )
    return list(result)


async def expire_pending(session: AsyncSession, *, now: datetime | None = None) -> list[Booking]:
    """Pending-записи, на которые владелец не ответил за pending_timeout_minutes.

    Действие задаёт СТО: 'confirm' или 'reject'. SKIP LOCKED — безопасно при нескольких воркерах.
    """
    now = now or _now()
    stmt = (
        select(Booking)
        .join(Organization, Booking.organization_id == Organization.id)
        .where(
            Booking.status == BookingStatus.PENDING,
            Booking.created_at + Organization.pending_timeout_minutes * literal_column("interval '1 minute'")
            < now,
        )
        .with_for_update(of=Booking, skip_locked=True)
    )
    expired = list(await session.scalars(stmt))
    for booking in expired:
        booking.status = (
            BookingStatus.CONFIRMED
            if booking.organization.pending_timeout_action == "confirm"
            else BookingStatus.REJECTED
        )
    await session.flush()
    return expired
