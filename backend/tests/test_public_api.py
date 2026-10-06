import datetime as dt

from sqlalchemy import select

from app.models import Booking, BookingStatus, ScheduleException, Service
from tests.factories import booking_payload, make_booking, make_world, next_weekday

TUESDAY = next_weekday(1)
SUNDAY = next_weekday(6)
BASE = "/api/v1/public/test-sto"


async def get_slots(client, day, service, slug="test-sto"):
    r = await client.get(f"/api/v1/public/{slug}/slots", params={"date": day.isoformat(), "service_id": str(service.id)})
    return r


async def test_get_organization_lists_only_active_services(client, session):
    w = await make_world(session)
    session.add(Service(organization_id=w.org.id, name="Скрытая", price=1, duration_minutes=30, is_active=False))
    await session.commit()

    r = await client.get(BASE)
    assert r.status_code == 200
    body = r.json()
    assert body["name"] == "Nomad Auto" and body["timezone"] == "Asia/Almaty"
    assert {s["name"] for s in body["services"]} == {"Замена масла", "Переобувка"}
    assert "telegram_chat_id" not in body and "telegram_bind_token" not in body  # внутренности не светим


async def test_unknown_slug_is_404(client):
    r = await client.get("/api/v1/public/nope")
    assert r.status_code == 404 and r.json()["code"] == "not_found"


async def test_slots_for_working_day(client, session):
    w = await make_world(session)
    r = await get_slots(client, TUESDAY, w.s30)
    assert r.status_code == 200
    slots = r.json()["slots"]
    assert slots[0] == "09:00" and slots[-1] == "17:30" and len(slots) == 18

    r60 = await get_slots(client, TUESDAY, w.s60)
    assert r60.json()["slots"][-1] == "17:00"  # 17:00–18:00 — последний, что влезает


async def test_slots_empty_on_day_off_and_exception(client, session):
    w = await make_world(session)
    assert (await get_slots(client, SUNDAY, w.s30)).json()["slots"] == []

    session.add(ScheduleException(organization_id=w.org.id, date=TUESDAY, reason="Праздник"))
    await session.commit()
    assert (await get_slots(client, TUESDAY, w.s30)).json()["slots"] == []


async def test_slots_rejects_past_and_too_far_dates(client, session):
    w = await make_world(session)
    yesterday = dt.date.today() - dt.timedelta(days=2)
    assert (await get_slots(client, yesterday, w.s30)).status_code == 422
    far = dt.date.today() + dt.timedelta(days=400)
    assert (await get_slots(client, far, w.s30)).status_code == 422


async def test_slots_service_must_belong_to_org_and_be_active(client, session):
    w = await make_world(session)
    other = await make_world(session, slug="other-sto")
    assert (await get_slots(client, TUESDAY, other.s30)).status_code == 404  # чужая услуга

    w.s30.is_active = False
    session.add(w.s30)
    await session.commit()
    assert (await get_slots(client, TUESDAY, w.s30)).status_code == 404


async def test_booking_happy_path(client, session):
    w = await make_world(session)
    r = await client.post(f"{BASE}/book", json=booking_payload(w, TUESDAY, "10:00", client_phone="+7 701 123 45 67", car_plate="123 abc 02", comment="  Стук спереди "))
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["status"] == "pending"
    assert body["start_time"].startswith(f"{TUESDAY}T10:00:00+05:00")
    assert body["end_time"].startswith(f"{TUESDAY}T10:30:00+05:00")
    assert body["service_name"] == "Замена масла" and body["service_price"] == 12000

    saved = (await session.scalars(select(Booking))).one()
    assert saved.client_phone == "+77011234567"  # нормализован
    assert saved.car_plate == "123ABC02" and saved.comment == "Стук спереди"
    assert saved.source.value == "client_widget"


async def test_second_booking_takes_other_bay_third_gets_409(client, session):
    w = await make_world(session, bays=2)
    codes = []
    for _ in range(3):
        codes.append((await client.post(f"{BASE}/book", json=booking_payload(w, TUESDAY, "10:00"))).status_code)
    assert codes == [201, 201, 409]

    bays = {b.work_bay_id for b in await session.scalars(select(Booking))}
    assert bays == {bay.id for bay in w.bays}

    slots = (await get_slots(client, TUESDAY, w.s30)).json()["slots"]
    assert "10:00" not in slots and "09:30" in slots and "10:30" in slots


async def test_slot_stays_visible_until_last_bay_is_taken(client, session):
    w = await make_world(session, bays=2)
    await client.post(f"{BASE}/book", json=booking_payload(w, TUESDAY, "10:00"))
    assert "10:00" in (await get_slots(client, TUESDAY, w.s30)).json()["slots"]


async def test_long_service_blocks_overlapping_short_slots(client, session):
    w = await make_world(session, bays=1)
    assert (await client.post(f"{BASE}/book", json=booking_payload(w, TUESDAY, "10:00", service=w.s60))).status_code == 201
    slots = (await get_slots(client, TUESDAY, w.s30)).json()["slots"]
    assert "10:00" not in slots and "10:30" not in slots
    assert "09:30" in slots and "11:00" in slots


async def test_off_grid_or_out_of_hours_time_is_rejected(client, session):
    w = await make_world(session)
    for hhmm in ("10:15", "08:00", "17:45", "18:00"):
        r = await client.post(f"{BASE}/book", json=booking_payload(w, TUESDAY, hhmm))
        assert r.status_code == 409, hhmm
    assert (await session.scalars(select(Booking))).all() == []


async def test_booking_on_day_off_is_rejected(client, session):
    w = await make_world(session)
    r = await client.post(f"{BASE}/book", json=booking_payload(w, SUNDAY, "10:00"))
    assert r.status_code == 409


async def test_booking_in_the_past_is_rejected(client, session):
    w = await make_world(session)
    r = await client.post(f"{BASE}/book", json=booking_payload(w, dt.date.today() - dt.timedelta(days=1), "10:00"))
    assert r.status_code == 422


async def test_validation_errors(client, session):
    w = await make_world(session)
    for bad in (
        {"client_phone": "12345"},
        {"client_name": " "},
        {"car_brand_model": ""},
        {"time": "25:99"},
    ):
        r = await client.post(f"{BASE}/book", json=booking_payload(w, TUESDAY, "10:00", **bad))
        assert r.status_code == 422, bad


async def test_cannot_book_foreign_service(client, session):
    w = await make_world(session)
    other = await make_world(session, slug="other-sto")
    r = await client.post(f"{BASE}/book", json=booking_payload(w, TUESDAY, "10:00", service=other.s30))
    assert r.status_code == 404


async def test_auto_confirm_creates_confirmed_booking(client, session):
    w = await make_world(session, auto_confirm=True)
    r = await client.post(f"{BASE}/book", json=booking_payload(w, TUESDAY, "10:00"))
    assert r.status_code == 201 and r.json()["status"] == "confirmed"


async def test_rejected_booking_frees_the_slot(client, session):
    w = await make_world(session, bays=1)
    r = await client.post(f"{BASE}/book", json=booking_payload(w, TUESDAY, "10:00"))
    assert (await client.post(f"{BASE}/book", json=booking_payload(w, TUESDAY, "10:00"))).status_code == 409

    b = await session.scalar(select(Booking))
    b.status = BookingStatus.REJECTED
    await session.commit()
    assert r.status_code == 201
    assert (await client.post(f"{BASE}/book", json=booking_payload(w, TUESDAY, "10:00"))).status_code == 201


async def test_health(client):
    r = await client.get("/health")
    assert r.status_code == 200 and r.json() == {"status": "ok"}
