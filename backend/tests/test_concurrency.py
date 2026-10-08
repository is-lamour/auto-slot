"""Главный тест: параллельные запросы на один слот не создают двойных броней."""

import asyncio

from sqlalchemy import func, select

from app.models import ACTIVE_STATUSES, Booking
from tests.factories import booking_payload, make_world, next_weekday

DAY = next_weekday(2)
BASE = "/api/v1/public/test-sto"


async def fire(client, w, n: int, hhmm="10:00", **kw) -> list[int]:
    results = await asyncio.gather(
        *[client.post(f"{BASE}/book", json=booking_payload(w, DAY, hhmm, **kw)) for _ in range(n)]
    )
    return [r.status_code for r in results]


async def test_parallel_requests_for_same_slot_two_bays(client, session):
    w = await make_world(session, bays=2)
    codes = await fire(client, w, 20)

    assert sorted(codes).count(201) == 2
    assert codes.count(409) == 18
    assert set(codes) == {201, 409}  # никаких 500

    rows = (await session.scalars(select(Booking).where(Booking.status.in_(ACTIVE_STATUSES)))).all()
    assert len(rows) == 2
    assert len({b.work_bay_id for b in rows}) == 2  # на разных постах


async def test_parallel_requests_single_bay_exactly_one_wins(client, session):
    w = await make_world(session, bays=1)
    codes = await fire(client, w, 15)
    assert codes.count(201) == 1 and codes.count(409) == 14


async def test_parallel_overlapping_but_different_start_times(client, session):
    """Пересекающиеся (не совпадающие) интервалы: 10:00–11:00 vs 10:30–11:00 — тоже конфликт."""
    w = await make_world(session, bays=1)
    reqs = []
    for _ in range(6):
        reqs.append(client.post(f"{BASE}/book", json=booking_payload(w, DAY, "10:00", service=w.s60)))
        reqs.append(client.post(f"{BASE}/book", json=booking_payload(w, DAY, "10:30")))
    codes = [r.status_code for r in await asyncio.gather(*reqs)]
    assert codes.count(201) == 1
    assert set(codes) <= {201, 409}


async def test_parallel_different_slots_all_succeed(client, session):
    w = await make_world(session, bays=1)
    times = ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30", "12:00", "12:30"]
    results = await asyncio.gather(*[client.post(f"{BASE}/book", json=booking_payload(w, DAY, t)) for t in times])
    assert [r.status_code for r in results] == [201] * len(times)
    assert await session.scalar(select(func.count()).select_from(Booking)) == len(times)


async def test_parallel_same_phone_cannot_exceed_limit_or_duplicate(client, session):
    """Advisory-lock по телефону: одновременные заявки с одного номера проверяются по очереди."""
    w = await make_world(session, bays=3)
    phone = "+7 701 999 00 00"
    same_slot = await fire(client, w, 6, "10:00", client_phone=phone)
    assert same_slot.count(201) == 1 and set(same_slot) <= {201, 409}

    times = ["11:00", "12:00", "13:00", "14:00", "15:00", "16:00"]
    results = await asyncio.gather(
        *[client.post(f"{BASE}/book", json=booking_payload(w, DAY, t, client_phone=phone)) for t in times]
    )
    codes = [r.status_code for r in results]
    assert codes.count(201) == 1 and set(codes) <= {201, 409}  # 1 уже есть + 1 = лимит 2
    assert await session.scalar(select(func.count()).select_from(Booking)) == 2
