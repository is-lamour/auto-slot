"""Таймер авто-истечения pending идёт только в рабочие часы СТО (график Пн–Сб 09:00–18:00, Вс выходной)."""

import datetime as dt

from app.models import BookingStatus, ScheduleException, ScheduleRule
from app.services import booking_service
from app.services.slots import working_time_between
from tests.factories import ALMATY, make_booking, make_world

# 2030-01-14 — понедельник
MON, TUE, WED, SAT, SUN = (dt.date(2030, 1, d) for d in (14, 15, 16, 19, 20))
NEXT_MON = dt.date(2030, 1, 21)


def at(day: dt.date, hhmm: str) -> dt.datetime:
    h, m = map(int, hhmm.split(":"))
    return dt.datetime.combine(day, dt.time(h, m), tzinfo=ALMATY)


async def expired_at(session, now: dt.datetime) -> list:
    expired = await booking_service.expire_pending(session, now=now)
    await session.commit()
    return [b.id for b in expired]


def test_working_time_between_sums_overlaps_only():
    windows = [(at(TUE, "09:00"), at(TUE, "13:00")), (at(TUE, "14:00"), at(TUE, "18:00"))]
    assert working_time_between(windows, at(TUE, "12:30"), at(TUE, "14:15")) == dt.timedelta(minutes=45)
    assert working_time_between(windows, at(TUE, "18:00"), at(TUE, "23:00")) == dt.timedelta(0)
    assert working_time_between([], at(TUE, "09:00"), at(TUE, "18:00")) == dt.timedelta(0)


async def test_daytime_booking_expires_as_before(session):
    w = await make_world(session, pending_timeout_minutes=30)
    b = await make_booking(session, w, start=at(WED, "15:00"), created_at=at(TUE, "11:00"))

    assert await expired_at(session, at(TUE, "11:29")) == []
    assert await expired_at(session, at(TUE, "11:31")) == [b.id]
    await session.refresh(b)
    assert b.status == BookingStatus.REJECTED


async def test_night_booking_waits_for_opening(session):
    w = await make_world(session, pending_timeout_minutes=30)
    b = await make_booking(session, w, start=at(WED, "15:00"), created_at=at(MON, "23:00"))

    # ночью и сразу после открытия запись жива: таймер стартует в 09:00
    for moment in (at(MON, "23:31"), at(TUE, "03:00"), at(TUE, "09:00"), at(TUE, "09:29")):
        assert await expired_at(session, moment) == []
    await session.refresh(b)
    assert b.status == BookingStatus.PENDING

    assert await expired_at(session, at(TUE, "09:31")) == [b.id]


async def test_timer_freezes_at_closing_and_resumes_next_morning(session):
    w = await make_world(session, pending_timeout_minutes=30)
    b = await make_booking(session, w, start=at(WED, "15:00"), created_at=at(MON, "17:50"))

    # до закрытия натикало 10 минут, оставшиеся 20 — с 09:00
    assert await expired_at(session, at(MON, "22:00")) == []
    assert await expired_at(session, at(TUE, "09:19")) == []
    assert await expired_at(session, at(TUE, "09:21")) == [b.id]


async def test_day_off_and_exception_day_are_skipped(session):
    w = await make_world(session, pending_timeout_minutes=30)
    # понедельник объявлен выходным (исключение), воскресенье выходное по графику
    session.add(ScheduleException(organization_id=w.org.id, date=NEXT_MON, is_day_off=True))
    b = await make_booking(session, w, start=at(NEXT_MON + dt.timedelta(days=2), "15:00"), created_at=at(SAT, "20:00"))

    assert await expired_at(session, at(SUN, "12:00")) == []
    assert await expired_at(session, at(NEXT_MON, "12:00")) == []
    tuesday = NEXT_MON + dt.timedelta(days=1)
    assert await expired_at(session, at(tuesday, "09:29")) == []
    assert await expired_at(session, at(tuesday, "09:31")) == [b.id]


async def test_one_off_shift_on_day_off_counts(session):
    w = await make_world(session, pending_timeout_minutes=30)
    # разовая смена в воскресенье 10:00–14:00
    session.add(
        ScheduleException(
            organization_id=w.org.id, date=SUN, is_day_off=False, start_time=dt.time(10), end_time=dt.time(14)
        )
    )
    b = await make_booking(session, w, start=at(NEXT_MON, "15:00"), created_at=at(SAT, "20:00"))

    assert await expired_at(session, at(SUN, "10:29")) == []
    assert await expired_at(session, at(SUN, "10:31")) == [b.id]


async def test_lunch_break_pauses_timer(session):
    w = await make_world(session, pending_timeout_minutes=30, close_at=dt.time(13))
    for dow in range(6):
        session.add(
            ScheduleRule(organization_id=w.org.id, day_of_week=dow, start_time=dt.time(14), end_time=dt.time(18))
        )
    b = await make_booking(session, w, start=at(WED, "15:00"), created_at=at(TUE, "12:50"))

    assert await expired_at(session, at(TUE, "13:45")) == []
    assert await expired_at(session, at(TUE, "14:19")) == []
    assert await expired_at(session, at(TUE, "14:21")) == [b.id]


async def test_timer_counts_from_delivery_in_working_hours(session):
    w = await make_world(session, pending_timeout_minutes=30)
    # создана днём, но уведомление дошло до мастера только ночью
    b = await make_booking(
        session, w, start=at(WED, "15:00"), created_at=at(MON, "17:00"), notified_at=at(MON, "22:00")
    )

    assert await expired_at(session, at(TUE, "09:29")) == []
    assert await expired_at(session, at(TUE, "09:31")) == [b.id]


async def test_booking_for_first_morning_slot_stays_pending_past_its_start(session):
    w = await make_world(session, pending_timeout_minutes=30, pending_timeout_action="confirm")
    b = await make_booking(session, w, start=at(TUE, "09:00"), created_at=at(MON, "23:00"))

    assert await expired_at(session, at(TUE, "09:10")) == []  # слот уже начался, но таймер ещё идёт
    assert await expired_at(session, at(TUE, "09:31")) == [b.id]
    await session.refresh(b)
    assert b.status == BookingStatus.CONFIRMED
