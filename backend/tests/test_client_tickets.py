import datetime as dt

from sqlalchemy import select

from app.models import Booking, BookingStatus
from tests.factories import booking_payload, make_world, next_weekday

TUESDAY = next_weekday(1)
WEDNESDAY = next_weekday(2)
BASE = "/api/v1/public/test-sto"
PHONE = "+7 701 555 00 01"


async def book(client, w, day, hhmm, **over):
    return await client.post(f"{BASE}/book", json=booking_payload(w, day, hhmm, **over))


# ───────────────────────────── защита от дублей по телефону ─────────────────────────────


async def test_same_phone_cannot_book_overlapping_time(client, session):
    w = await make_world(session, bays=3)
    assert (await book(client, w, TUESDAY, "10:00", client_phone=PHONE)).status_code == 201

    r = await book(client, w, TUESDAY, "10:00", client_phone=PHONE)
    assert r.status_code == 409 and r.json()["code"] == "duplicate_booking"
    assert "уже есть активная запись" in r.json()["detail"]

    # пересечение внутри 60-минутной услуги тоже ловится, формат номера не важен
    r = await book(client, w, TUESDAY, "10:00", client_phone="8 701 555 00 01", service=w.s60)
    assert r.json()["code"] == "duplicate_booking"
    assert len((await session.scalars(select(Booking))).all()) == 1


async def test_same_phone_can_book_adjacent(client, session):
    w = await make_world(session)
    assert (await book(client, w, TUESDAY, "10:00", client_phone=PHONE)).status_code == 201
    assert (await book(client, w, TUESDAY, "10:30", client_phone=PHONE)).status_code == 201  # встык: [10:00,10:30) и [10:30,…)


async def test_same_phone_can_book_other_day(client, session):
    w = await make_world(session)
    assert (await book(client, w, TUESDAY, "10:00", client_phone=PHONE)).status_code == 201
    assert (await book(client, w, WEDNESDAY, "10:00", client_phone=PHONE)).status_code == 201


async def test_other_phone_can_still_take_same_time(client, session):
    w = await make_world(session, bays=2)
    assert (await book(client, w, TUESDAY, "10:00", client_phone=PHONE)).status_code == 201
    assert (await book(client, w, TUESDAY, "10:00", client_phone="+7 701 555 00 02")).status_code == 201


async def test_cancelled_booking_does_not_block_same_phone(client, session):
    w = await make_world(session)
    token = (await book(client, w, TUESDAY, "10:00", client_phone=PHONE)).json()["manage_token"]
    assert (await client.post(f"{BASE}/bookings/{token}/cancel")).status_code == 200
    assert (await book(client, w, TUESDAY, "10:00", client_phone=PHONE)).status_code == 201


async def test_phone_limit_of_two_active_future_bookings(client, session):
    w = await make_world(session)
    for hhmm in ("09:00", "10:00"):
        assert (await book(client, w, TUESDAY, hhmm, client_phone=PHONE)).status_code == 201
    r = await book(client, w, TUESDAY, "12:00", client_phone=PHONE)
    assert r.status_code == 409 and r.json()["code"] == "too_many_bookings"
    # другой номер не затронут
    assert (await book(client, w, TUESDAY, "12:00", client_phone="+7 701 555 00 03")).status_code == 201


async def test_duplicate_check_is_scoped_to_organization(client, session):
    w1 = await make_world(session)
    w2 = await make_world(session, slug="other-sto")
    assert (await book(client, w1, TUESDAY, "10:00", client_phone=PHONE)).status_code == 201
    r = await client.post("/api/v1/public/other-sto/book", json=booking_payload(w2, TUESDAY, "10:00", client_phone=PHONE))
    assert r.status_code == 201


# ───────────────────────────────────── талон по токену ─────────────────────────────────


async def test_create_returns_token_and_only_hash_is_stored(client, session):
    w = await make_world(session)
    body = (await book(client, w, TUESDAY, "10:00", car_plate="123abc02")).json()
    token = body["manage_token"]
    assert len(token) >= 30
    saved = (await session.scalars(select(Booking))).one()
    assert saved.manage_token_hash and token not in saved.manage_token_hash and len(saved.manage_token_hash) == 64


async def test_get_ticket_by_token(client, session):
    w = await make_world(session)
    token = (await book(client, w, TUESDAY, "10:00", car_plate="123abc02")).json()["manage_token"]

    r = await client.get(f"{BASE}/bookings/{token}")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "pending" and body["start_time"].startswith(f"{TUESDAY}T10:00:00+05:00")
    assert body["car_brand_model"] == "Toyota Camry 70, 2021" and body["car_plate"] == "123ABC02"
    assert body["organization_address"] and "manage_token" not in body  # токен повторно не отдаём
    assert "client_phone" not in body


async def test_ticket_unknown_token_and_foreign_org_are_404(client, session):
    w = await make_world(session)
    await make_world(session, slug="other-sto")
    token = (await book(client, w, TUESDAY, "10:00")).json()["manage_token"]

    assert (await client.get(f"{BASE}/bookings/not-a-real-token")).status_code == 404
    assert (await client.get(f"/api/v1/public/other-sto/bookings/{token}")).status_code == 404  # чужое СТО
    assert (await client.post(f"/api/v1/public/other-sto/bookings/{token}/cancel")).status_code == 404
    assert (await session.scalars(select(Booking))).one().status == BookingStatus.PENDING


async def test_client_cancel_frees_slot_and_notifies(client, session, monkeypatch):
    from app.services.telegram_service import telegram

    notified = []

    async def fake(booking_id):
        notified.append(booking_id)

    monkeypatch.setattr(telegram, "notify_client_cancelled", fake)

    w = await make_world(session, bays=1)
    body = (await book(client, w, TUESDAY, "10:00")).json()
    assert (await book(client, w, TUESDAY, "10:00")).status_code == 409  # пост единственный, занят

    r = await client.post(f"{BASE}/bookings/{body['manage_token']}/cancel")
    assert r.status_code == 200 and r.json()["status"] == "cancelled"
    assert [str(i) for i in notified] == [body["id"]]
    assert (await book(client, w, TUESDAY, "10:00")).status_code == 201  # слот свободен


async def test_cancel_twice_or_rejected_booking_is_409(client, session):
    w = await make_world(session)
    token = (await book(client, w, TUESDAY, "10:00")).json()["manage_token"]
    assert (await client.post(f"{BASE}/bookings/{token}/cancel")).status_code == 200
    r = await client.post(f"{BASE}/bookings/{token}/cancel")
    assert r.status_code == 409 and r.json()["code"] == "invalid_transition"

    token2 = (await book(client, w, WEDNESDAY, "10:00")).json()["manage_token"]
    b = (await session.scalars(select(Booking).where(Booking.status == BookingStatus.PENDING))).one()
    b.status = BookingStatus.REJECTED
    await session.commit()
    assert (await client.post(f"{BASE}/bookings/{token2}/cancel")).status_code == 409


async def test_cannot_cancel_started_booking(client, session):
    w = await make_world(session)
    token = (await book(client, w, TUESDAY, "10:00")).json()["manage_token"]
    b = (await session.scalars(select(Booking))).one()
    b.start_time -= dt.timedelta(days=30)
    b.end_time -= dt.timedelta(days=30)
    await session.commit()
    r = await client.post(f"{BASE}/bookings/{token}/cancel")
    assert r.status_code == 409 and "началась" in r.json()["detail"]
