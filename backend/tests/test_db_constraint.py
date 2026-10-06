"""Гарантия двойной брони на уровне PostgreSQL (EXCLUDE USING gist)."""

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.models import BookingStatus
from app.services.booking_service import is_exclusion_violation
from tests.factories import local_dt, make_booking, make_world, next_weekday

DAY = next_weekday(1)


async def test_constraint_exists(session):
    found = await session.scalar(text("SELECT conname FROM pg_constraint WHERE conname = 'ex_bookings_no_overlap'"))
    assert found == "ex_bookings_no_overlap"


async def test_overlap_on_same_bay_is_rejected_by_db(session):
    w = await make_world(session)
    await make_booking(session, w, start=local_dt(DAY, "10:00"))
    with pytest.raises(IntegrityError) as err:
        await make_booking(session, w, start=local_dt(DAY, "10:15"))
    assert is_exclusion_violation(err.value)


async def test_adjacent_intervals_are_allowed(session):
    w = await make_world(session)
    await make_booking(session, w, start=local_dt(DAY, "10:00"))
    await make_booking(session, w, start=local_dt(DAY, "10:30"))  # встык — ок
    await make_booking(session, w, start=local_dt(DAY, "09:30"))


async def test_same_time_on_other_bay_is_allowed(session):
    w = await make_world(session)
    await make_booking(session, w, bay=0, start=local_dt(DAY, "10:00"))
    await make_booking(session, w, bay=1, start=local_dt(DAY, "10:00"))


@pytest.mark.parametrize("status", [BookingStatus.REJECTED, BookingStatus.CANCELLED, BookingStatus.COMPLETED])
async def test_inactive_statuses_do_not_block(session, status):
    w = await make_world(session)
    await make_booking(session, w, start=local_dt(DAY, "10:00"), status=status)
    await make_booking(session, w, start=local_dt(DAY, "10:00"))  # место свободно


async def test_check_constraint_rejects_inverted_range(session):
    w = await make_world(session)
    with pytest.raises(IntegrityError):
        await make_booking(session, w, start=local_dt(DAY, "10:00"), minutes=-30)
