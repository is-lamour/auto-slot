import uuid
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import ColumnElement, and_, func, literal_column, not_, select
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import now_utc
from app.core.config import get_settings
from app.core.errors import (
    DuplicateBooking,
    Forbidden,
    InvalidRequest,
    InvalidTransition,
    NotFound,
    OnlineBookingUnavailable,
    OrgDailyLimit,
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
MAX_ACTIVE_BOOKINGS_PER_PHONE = 2

# Сколько времени повторяем недоставленное уведомление о записи и через сколько после создания
# записи за него берётся воркер (до этого его отправляет фоновая задача эндпоинта)
NOTIFY_RETRY_WINDOW = timedelta(hours=24)
NOTIFY_RETRY_GRACE = timedelta(seconds=60)

# Редакция текста согласия на обработку персональных данных (страница /consent, дата в её шапке).
# Меняется вместе с текстом в frontend/src/legal — по ней видно, с какой редакцией согласился клиент
CLIENT_CONSENT_VERSION = "2026-10-21"

# Разрешённые переходы статусов
ALLOWED_TRANSITIONS: dict[BookingStatus, set[BookingStatus]] = {
    BookingStatus.PENDING: {BookingStatus.CONFIRMED, BookingStatus.REJECTED, BookingStatus.CANCELLED},
    BookingStatus.CONFIRMED: {BookingStatus.COMPLETED, BookingStatus.CANCELLED},
}


def _now() -> datetime:
    # Через core.clock: в dev время может быть остановлено (DEV_FIXED_NOW), см. там же
    return now_utc()


def _sqlstate(exc: DBAPIError) -> str | None:
    orig = exc.orig
    for candidate in (orig, getattr(orig, "__cause__", None)):
        code = getattr(candidate, "sqlstate", None) or getattr(candidate, "pgcode", None)
        if code:
            return code
    return None


def is_exclusion_violation(exc: DBAPIError) -> bool:
    """SQLSTATE 23P01 — сработал EXCLUDE-констрейнт (пересечение записей на посту)."""
    return _sqlstate(exc) == "23P01"


def is_bay_conflict(exc: DBAPIError) -> bool:
    """Пост заняла параллельная транзакция: 23P01 либо 40P01.

    40P01 (deadlock) Postgres выдаёт, когда две транзакции одновременно вставили пересекающиеся
    строки и каждая ждёт другую при проверке EXCLUDE: одна из них всё равно проиграла бы с 23P01.
    """
    return _sqlstate(exc) in ("23P01", "40P01")


def service_snapshot(org: Organization, service: Service) -> dict[str, str | int]:
    """Поля записи, которые фиксируют услугу на момент создания: название, цена, валюта, длительность."""
    return {
        "service_name": service.name,
        "price": service.price,
        "currency": org.currency,
        "duration_min": service.duration_minutes,
    }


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


def _windows_for(
    day: date, rules: list[ScheduleRule], exception: ScheduleException | None, tz: ZoneInfo
) -> list[slotmath.Interval]:
    """Рабочие окна дня по правилам ЕГО дня недели и исключению на эту дату (если есть)."""
    if exception is not None:
        if exception.is_day_off:
            return []
        # Разовая смена целиком заменяет правила дня недели
        return [slotmath.local_window(day, exception.start_time, exception.end_time, tz)]

    if not rules or any(r.is_day_off for r in rules):
        return []

    return [slotmath.local_window(day, r.start_time, r.end_time, tz) for r in rules]


async def _working_windows(session: AsyncSession, org: Organization, day: date) -> list[slotmath.Interval]:
    exception = await session.scalar(
        select(ScheduleException).where(
            ScheduleException.organization_id == org.id, ScheduleException.date == day
        )
    )
    rules = list(
        await session.scalars(
            select(ScheduleRule).where(
                ScheduleRule.organization_id == org.id, ScheduleRule.day_of_week == day.weekday()
            )
        )
    )
    return _windows_for(day, rules, exception, ZoneInfo(org.timezone))


async def _working_time_between(
    session: AsyncSession, org: Organization, start: datetime, end: datetime
) -> timedelta:
    """Сколько рабочего времени СТО (по графику и исключениям) прошло между start и end."""
    tz = ZoneInfo(org.timezone)
    first, last = start.astimezone(tz).date(), end.astimezone(tz).date()
    rules = list(await session.scalars(select(ScheduleRule).where(ScheduleRule.organization_id == org.id)))
    exceptions = {
        ex.date: ex
        for ex in await session.scalars(
            select(ScheduleException).where(
                ScheduleException.organization_id == org.id, ScheduleException.date.between(first, last)
            )
        )
    }
    total = timedelta(0)
    day = first
    while day <= last:
        day_rules = [r for r in rules if r.day_of_week == day.weekday()]
        total += slotmath.working_time_between(_windows_for(day, day_rules, exceptions.get(day), tz), start, end)
        day += timedelta(days=1)
    return total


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
        # FOR NO KEY UPDATE: записи на посты одного СТО создаются по очереди — следующая транзакция дождётся
        # нашей и увидит уже занятый слот (чистый 409, без дедлока на EXCLUDE). Заодно пост нельзя отключить
        # посреди создания записи (admin_service.update_bay берёт FOR UPDATE и дождётся нас), а уже
        # отключённый пост сюда не попадёт — условие is_active перепроверяется
        bays_stmt = bays_stmt.with_for_update(key_share=True)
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


async def list_slots_range(
    session: AsyncSession,
    org: Organization,
    service: Service,
    first: date,
    days: int,
    *,
    now: datetime | None = None,
) -> list[tuple[date, list[str]]]:
    """Слоты на days дней подряд, начиная с first. В отличие от list_slots, день вне допустимого
    диапазона (прошедший или за горизонтом записи) — не ошибка, а пустой список: лента дат
    запрашивается целиком, и её хвост может выходить за горизонт."""
    now = now or _now()
    tz = ZoneInfo(org.timezone)
    today = now.astimezone(tz).date()
    last = today + timedelta(days=get_settings().booking_horizon_days)
    result: list[tuple[date, list[str]]] = []
    for offset in range(days):
        day = first + timedelta(days=offset)
        if not today <= day <= last:
            result.append((day, []))
            continue
        starts, _, _ = await _available_starts(session, org, service, day, now)
        result.append((day, [s.astimezone(tz).strftime("%H:%M") for s in starts]))
    return result


# ─────────────────────────────── создание записи ──────────────────────────────


async def _check_org_daily_limit(session: AsyncSession, org: Organization, now: datetime) -> None:
    """Защита расписания СТО от флуда: не больше N записей из виджета за сутки (любой статус —
    отменённые тоже считаются, иначе лимит обходится отменой). Посты СТО уже заблокированы
    (_day_context), поэтому параллельные заявки считаются по очереди. Записи мастера не ограничены.
    """
    limit = get_settings().booking_daily_limit_per_org
    created = await session.scalar(
        select(func.count())
        .select_from(Booking)
        .where(
            Booking.organization_id == org.id,
            Booking.source == BookingSource.CLIENT_WIDGET,
            Booking.created_at > now - timedelta(days=1),
        )
    )
    if created >= limit:
        raise OrgDailyLimit(f"Онлайн-запись временно недоступна. Позвоните в СТО: {org.phone}")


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
    consent_version: str | None = None,
    now: datetime | None = None,
) -> tuple[Booking, str]:
    """Создаёт запись и flush'ит её (commit — на вызывающем). Возвращает (запись, manage_token).

    manage_token — секрет из ссылки на талон; в БД лежит только его хеш, так что показать его
    можно один раз — в ответе на создание.

    Защита от гонок: посты СТО блокируются на время создания (см. _day_context), а последний рубеж —
    констрейнт ex_bookings_no_overlap: вставляем на каждый свободный пост в SAVEPOINT; если пост всё же
    заняли (23P01 или дедлок 40P01), пробуем следующий. Если не осталось постов — 409.
    """
    now = now or _now()
    if org.telegram_chat_id is None:
        # Без привязанного чата заявку никто не увидит: уведомить некого, а в админку без привязки не войти
        raise OnlineBookingUnavailable(f"Онлайн-запись временно недоступна, свяжитесь по телефону: {org.phone}")
    validate_day(org, day, now)

    starts, bays, busy = await _available_starts(session, org, service, day, now, lock_bays=True)
    tz = ZoneInfo(org.timezone)
    start_utc = datetime.combine(day, start_at, tzinfo=tz).astimezone(UTC)
    if start_utc not in starts:
        raise SlotUnavailable("Это время недоступно. Выберите другое")

    end_utc = start_utc + timedelta(minutes=service.duration_minutes)
    await _check_org_daily_limit(session, org, now)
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
            consent_at=now if consent_version else None,
            consent_version=consent_version,
            **service_snapshot(org, service),
        )
        try:
            async with session.begin_nested():
                session.add(booking)
                await session.flush()
            return booking, token
        except DBAPIError as exc:
            if not is_bay_conflict(exc):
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
    client_phone: str | None = None,
    car_brand_model: str | None = None,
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
    # FOR NO KEY UPDATE — см. _day_context: записи на пост создаются по очереди, пост не отключить посреди создания
    stmt = stmt.order_by(WorkBay.sort_order, WorkBay.name, WorkBay.id).with_for_update(key_share=True)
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
            **service_snapshot(org, service),
        )
        try:
            async with session.begin_nested():
                session.add(booking)
                await session.flush()
            return booking
        except DBAPIError as exc:
            if not is_bay_conflict(exc):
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
    limit: int | None = None,
) -> list[Booking]:
    """Записи СТО с началом в [from_date, to_date] включительно (даты в часовом поясе СТО).
    limit — не больше стольких записей (выгрузка берёт на одну больше лимита, чтобы узнать о превышении)."""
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
    stmt = stmt.order_by(Booking.start_time, Booking.id)
    if limit is not None:
        stmt = stmt.limit(limit)
    return list(await session.scalars(stmt))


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
    actor_name: str | None = None,
    organization_id: uuid.UUID | None = None,
) -> Booking:
    """Меняет статус под блокировкой строки.

    actor_chat_id — проверка прав из Telegram; actor_name — имя нажавшего (подпись в карточке, в группе
    кнопки жмёт любой участник); organization_id — из админки (чужая запись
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
    # Смена не из бота (админка) сбрасывает подпись: иначе в карточке остался бы чужой «Подтвердил …»
    booking.status_actor = actor_name[:120] if actor_name else None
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
    booking.status_actor = None  # отменил клиент, а не тот, кто подтверждал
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


def _awaiting_delivery(now: datetime) -> ColumnElement[bool]:
    """Уведомление в Telegram ещё не дошло, но чат привязан и окно повторов не истекло."""
    return and_(
        Booking.notified_at.is_(None),
        Organization.telegram_chat_id.is_not(None),
        Booking.created_at >= now - NOTIFY_RETRY_WINDOW,
    )


async def undelivered_booking_ids(
    session: AsyncSession, *, now: datetime | None = None, limit: int = 20
) -> list[uuid.UUID]:
    """Активные записи из виджета, о которых СТО ещё не узнало из Telegram (старые первыми).

    Совсем свежие пропускаем: их прямо сейчас отправляет фоновая задача эндпоинта /book.
    """
    now = now or _now()
    result = await session.scalars(
        select(Booking.id)
        .join(Organization, Booking.organization_id == Organization.id)
        .where(
            _awaiting_delivery(now),
            Booking.source == BookingSource.CLIENT_WIDGET,
            Booking.status.in_(ACTIVE_STATUSES),
            Booking.created_at <= now - NOTIFY_RETRY_GRACE,
        )
        .order_by(Booking.created_at)
        .limit(limit)
    )
    return list(result)


async def expire_pending(
    session: AsyncSession, *, now: datetime | None = None, require_delivery: bool = False
) -> list[Booking]:
    """Pending-записи, на которые владелец не ответил за pending_timeout_minutes.

    Таймер идёт с момента доставки уведомления (notified_at), а если его нет — с создания записи,
    и только в рабочие часы СТО (график + исключения): ночью, в обед и в выходной он стоит. Заявка,
    пришедшая в 23:00, истечёт не раньше чем через pending_timeout_minutes после открытия.
    require_delivery=True (бот работает): запись, о которой владелец ещё не узнал, не истекает, пока
    идут повторы отправки (NOTIFY_RETRY_WINDOW) — клиент не получает отказ из-за сбоя Telegram.
    Действие задаёт СТО: 'confirm' или 'reject'. SKIP LOCKED — безопасно при нескольких воркерах.
    """
    now = now or _now()
    conditions = [
        Booking.status == BookingStatus.PENDING,
        func.coalesce(Booking.notified_at, Booking.created_at)
        + Organization.pending_timeout_minutes * literal_column("interval '1 minute'")
        < now,
    ]
    if require_delivery:
        conditions.append(not_(_awaiting_delivery(now)))
    stmt = (
        select(Booking)
        .join(Organization, Booking.organization_id == Organization.id)
        .where(*conditions)
        .with_for_update(of=Booking, skip_locked=True)
    )
    # SQL отбирает по обычным часам (необходимое условие), рабочее время досчитываем здесь
    expired = []
    for booking in list(await session.scalars(stmt)):
        org = booking.organization
        waited = await _working_time_between(session, org, booking.notified_at or booking.created_at, now)
        if waited < timedelta(minutes=org.pending_timeout_minutes):
            continue
        expired.append(booking)
        booking.status = (
            BookingStatus.CONFIRMED
            if booking.organization.pending_timeout_action == "confirm"
            else BookingStatus.REJECTED
        )
    await session.flush()
    return expired
