"""Сид демо-станции для лендинга: профиль demo, привязка чата-заглушки, идемпотентность."""

import datetime as dt

from sqlalchemy import func, select

from app.models import Booking, Organization, ScheduleRule, Service, WorkBay
from app.scripts.seed import ensure_station
from tests.factories import next_weekday

SLUG = "test-sto"
BASE = f"/api/v1/public/{SLUG}"
STUB_CHAT = 900_000_002
TUESDAY = next_weekday(1)
SUNDAY = next_weekday(6)


async def count(session, model) -> int:
    return await session.scalar(select(func.count()).select_from(model))


async def slots_for(client, day: dt.date, service_id: str) -> list[str]:
    r = await client.get(f"{BASE}/slots", params={"date": day.isoformat(), "service_id": service_id})
    assert r.status_code == 200, r.text
    return r.json()["slots"]


async def test_demo_profile_creates_bays_services_and_schedule(session):
    res = await ensure_station(session, SLUG, "Демо СТО", profile="demo", chat_id=STUB_CHAT)
    assert res.created and res.chat_bound and not res.chat_conflict

    bays = (await session.scalars(select(WorkBay).order_by(WorkBay.sort_order))).all()
    assert [b.name for b in bays] == ["Подъёмник 1", "Подъёмник 2", "Пост диагностики"]
    assert all(b.is_active for b in bays)

    services = (await session.scalars(select(Service).order_by(Service.price))).all()
    assert {(s.name, s.price, s.duration_minutes) for s in services} == {
        ("Замена масла и фильтра", 12000, 30),
        ("Диагностика ходовой части", 6000, 40),
        ("Замена тормозных колодок", 15000, 60),
        ("Переобувка R16–R17", 14000, 60),
    }
    assert all(s.is_active for s in services)

    rules = (await session.scalars(select(ScheduleRule))).all()
    working = [r for r in rules if not r.is_day_off]
    assert {r.day_of_week for r in working} == {0, 1, 2, 3, 4, 5}
    assert len(working) == 6  # по одному окну в день: без обеденного перерыва
    assert all((r.start_time, r.end_time) == (dt.time(9), dt.time(20)) for r in working)
    assert [r.day_of_week for r in rules if r.is_day_off] == [6]

    org = await session.scalar(select(Organization))
    assert org.slot_step_minutes == 30 and org.currency == "KZT" and org.timezone == "Asia/Almaty"


async def test_demo_station_widget_is_open_and_full_booking_cycle_works(client, session):
    await ensure_station(session, SLUG, "Демо СТО", profile="demo", chat_id=STUB_CHAT)

    org = (await client.get(BASE)).json()
    assert org["online_booking"] is True
    assert len(org["services"]) == 4
    oil = next(s for s in org["services"] if s["name"] == "Замена масла и фильтра")
    diag = next(s for s in org["services"] if s["name"] == "Диагностика ходовой части")

    oil_slots = await slots_for(client, TUESDAY, oil["id"])
    assert oil_slots[0] == "09:00" and oil_slots[-1] == "19:30" and len(oil_slots) == 22  # шаг 30 мин, без обеда
    assert "13:00" in oil_slots and "13:30" in oil_slots
    diag_slots = await slots_for(client, TUESDAY, diag["id"])
    assert diag_slots[-1] == "19:00"  # 40 минут должны уложиться до 20:00
    assert await slots_for(client, SUNDAY, oil["id"]) == []

    before = await count(session, Booking)  # профиль demo уже положил демо-записи на сегодня и завтра
    r = await client.post(
        f"{BASE}/book",
        json={
            "service_id": oil["id"],
            "date": TUESDAY.isoformat(),
            "time": "10:00",
            "client_name": "Асхат",
            "client_phone": "+7 701 555 12 34",
            "car_brand_model": "Toyota Camry 70, 2021",
            "consent": True,
        },
    )
    assert r.status_code == 201, r.text
    assert await count(session, Booking) == before + 1
    assert "10:00" in await slots_for(client, TUESDAY, oil["id"])  # три поста: слот остаётся свободным


async def test_without_chat_the_widget_is_closed(client, session):
    """Регрессия «Онлайн-запись временно недоступна»: данные есть, но без чата виджет закрыт."""
    res = await ensure_station(session, SLUG, "Демо СТО", profile="demo")
    assert res.created and not res.chat_bound
    org = (await client.get(BASE)).json()
    assert org["online_booking"] is False and len(org["services"]) == 4


async def test_rerun_fills_empty_chat_without_recreating_data(client, session):
    await ensure_station(session, SLUG, "Демо СТО", profile="demo")
    before = (await count(session, WorkBay), await count(session, Service), await count(session, ScheduleRule))

    res = await ensure_station(session, SLUG, "Демо СТО", profile="demo", chat_id=STUB_CHAT)
    assert not res.created and res.chat_bound

    after = (await count(session, WorkBay), await count(session, Service), await count(session, ScheduleRule))
    assert after == before == (3, 4, 7)
    assert (await client.get(BASE)).json()["online_booking"] is True


async def test_existing_chat_is_never_overwritten(session):
    await ensure_station(session, SLUG, "Демо СТО", profile="demo", chat_id=111)
    res = await ensure_station(session, SLUG, "Демо СТО", profile="demo", chat_id=STUB_CHAT)
    assert not res.chat_bound and not res.chat_conflict
    org = await session.scalar(select(Organization))
    assert org.telegram_chat_id == 111


async def test_chat_taken_by_another_station_is_reported_not_crashed(session):
    await ensure_station(session, "nomad-auto", "Nomad Auto", chat_id=STUB_CHAT)
    res = await ensure_station(session, SLUG, "Демо СТО", profile="demo", chat_id=STUB_CHAT)
    assert res.created and res.chat_conflict and not res.chat_bound
    demo = await session.scalar(select(Organization).where(Organization.slug == SLUG))
    assert demo.telegram_chat_id is None


async def test_default_profile_is_unchanged(session):
    """nomad-auto создаётся как раньше: 3 поста, 5 услуг, обеденный перерыв 13:00–14:00."""
    await ensure_station(session, "nomad-auto", "Nomad Auto")
    bays = (await session.scalars(select(WorkBay).order_by(WorkBay.sort_order))).all()
    assert [b.name for b in bays] == ["Подъемник 1", "Подъемник 2", "Яма"]
    assert await count(session, Service) == 5
    monday = (
        await session.scalars(
            select(ScheduleRule).where(ScheduleRule.day_of_week == 0).order_by(ScheduleRule.start_time)
        )
    ).all()
    assert [(r.start_time, r.end_time) for r in monday] == [(dt.time(9), dt.time(13)), (dt.time(14), dt.time(20))]
    org = await session.scalar(select(Organization))
    assert org.telegram_chat_id is None  # без --chat-id привязки нет, как и раньше


async def test_demo_profile_creates_demo_users_and_bookings_idempotently(session):
    from app.models import User
    from app.services import demo_service

    res = await ensure_station(session, SLUG, "Демо СТО", profile="demo", chat_id=STUB_CHAT)
    assert res.demo_users and res.demo_bookings == 9

    users = (await session.scalars(select(User).order_by(User.phone))).all()
    assert [(u.full_name, u.role.value) for u in users] == [("Демо-владелец", "OWNER"), ("Демо-мастер", "MASTER")]
    assert all(u.organization_id == res.org.id and u.is_active for u in users)
    assert all(u.password_hash.startswith("$2") for u in users)  # случайный пароль: войти по паролю нельзя

    again = await ensure_station(session, SLUG, "Демо СТО", profile="demo", chat_id=STUB_CHAT)
    assert again.demo_users and again.demo_bookings == 0
    assert await count(session, User) == 2
    demo_rows = await session.scalar(
        select(func.count()).select_from(Booking).where(Booking.client_phone.like(f"{demo_service.DEMO_PHONE_PREFIX}%"))
    )
    assert demo_rows == 9


async def test_default_profile_creates_no_demo_users(session):
    from app.models import User

    res = await ensure_station(session, "nomad-auto", "Nomad Auto")
    assert not res.demo_users
    assert await count(session, User) == 0
