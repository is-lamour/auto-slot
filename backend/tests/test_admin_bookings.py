import asyncio
import datetime as dt
import uuid

from sqlalchemy import select

from app.models import Booking, BookingSource, BookingStatus
from app.services.telegram_service import telegram
from tests.conftest import FakeBot
from tests.factories import local_dt, make_booking, make_world, next_weekday
from tests.test_admin_auth import auth_headers

BASE = "/api/v1/admin/bookings"
DAY = next_weekday(2)  # среда
CHAT_A, CHAT_B = 555_001, 555_002


def quick_payload(w, hhmm="10:00", **over) -> dict:
    return {
        "service_id": str(w.s30.id),
        "date": DAY.isoformat(),
        "time": hhmm,
        "client_name": "Ержан",
        "client_phone": "8 701 765 43 21",
        "car_brand_model": "Kia Rio, 2018",
        **over,
    }


# ───────────────────────────── список / календарь ─────────────────────────────


async def test_list_filters_by_range_bay_and_status(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    b1 = await make_booking(session, w, bay=0, start=local_dt(DAY, "10:00"), status=BookingStatus.CONFIRMED)
    b2 = await make_booking(session, w, bay=1, start=local_dt(DAY, "11:00"))  # pending
    await make_booking(session, w, bay=0, start=local_dt(DAY, "12:00"), status=BookingStatus.CANCELLED)
    await make_booking(session, w, bay=0, start=local_dt(DAY + dt.timedelta(days=1), "10:00"))
    h = await auth_headers(client, session, w)
    day = DAY.isoformat()

    r = await client.get(BASE, params={"from_date": day, "to_date": day}, headers=h)
    assert r.status_code == 200
    rows = r.json()
    # отменённые тоже видны, чужие дни — нет; порядок по времени
    assert [x["id"] for x in rows][:2] == [str(b1.id), str(b2.id)] and len(rows) == 3
    assert rows[0]["start_time"].startswith(f"{day}T10:00:00+05:00")
    assert rows[0]["service"]["name"] == "Замена масла" and rows[0]["work_bay"]["name"] == "Подъемник 1"

    r = await client.get(BASE, params={"from_date": day, "to_date": day, "status": ["pending", "confirmed"]}, headers=h)
    assert [x["id"] for x in r.json()] == [str(b1.id), str(b2.id)]

    r = await client.get(BASE, params={"from_date": day, "to_date": day, "work_bay_id": str(w.bays[1].id)}, headers=h)
    assert [x["id"] for x in r.json()] == [str(b2.id)]

    two_days = (DAY + dt.timedelta(days=1)).isoformat()
    r = await client.get(BASE, params={"from_date": day, "to_date": two_days}, headers=h)
    assert len(r.json()) == 4


async def test_list_day_boundaries_use_organization_timezone(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    # 00:30 по Алматы — это ещё предыдущие сутки по UTC, но день записи всё равно DAY
    early = await make_booking(session, w, start=local_dt(DAY, "00:30"))
    late = await make_booking(session, w, bay=1, start=local_dt(DAY, "23:30"))
    h = await auth_headers(client, session, w)
    r = await client.get(BASE, params={"from_date": DAY.isoformat(), "to_date": DAY.isoformat()}, headers=h)
    assert {x["id"] for x in r.json()} == {str(early.id), str(late.id)}


async def test_list_validates_range(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    r = await client.get(BASE, params={"from_date": "2030-02-02", "to_date": "2030-02-01"}, headers=h)
    assert r.status_code == 422
    r = await client.get(BASE, params={"from_date": "2030-01-01", "to_date": "2031-01-01"}, headers=h)
    assert r.status_code == 422
    r = await client.get(BASE, params={"from_date": "2030-01-01", "to_date": "2030-01-02", "status": "bogus"}, headers=h)
    assert r.status_code == 422


# ───────────────────────────── Quick Booking ─────────────────────────────


async def test_quick_booking_is_confirmed_manual_and_takes_first_bay(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)

    r = await client.post(f"{BASE}/quick", json=quick_payload(w), headers=h)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["status"] == "confirmed" and body["source"] == "manual_admin"
    assert body["work_bay"]["id"] == str(w.bays[0].id)
    assert body["client_phone"] == "+77017654321"
    assert body["start_time"].startswith(f"{DAY.isoformat()}T10:00:00+05:00")

    # занятый пост пропускается — второй идёт на следующий; третий — 409
    r2 = await client.post(f"{BASE}/quick", json=quick_payload(w), headers=h)
    assert r2.status_code == 201 and r2.json()["work_bay"]["id"] == str(w.bays[1].id)
    r3 = await client.post(f"{BASE}/quick", json=quick_payload(w), headers=h)
    assert r3.status_code == 409 and r3.json()["code"] == "slot_unavailable"


async def test_quick_booking_blocks_public_slot(session, client):
    w = await make_world(session, chat_id=CHAT_A, bays=1)
    h = await auth_headers(client, session, w)
    await client.post(f"{BASE}/quick", json=quick_payload(w), headers=h)
    r = await client.get(
        "/api/v1/public/test-sto/slots", params={"date": DAY.isoformat(), "service_id": str(w.s30.id)}
    )
    assert "10:00" not in r.json()["slots"] and "09:30" in r.json()["slots"]


async def test_quick_booking_bypasses_schedule_but_not_overlap(session, client):
    w = await make_world(session, chat_id=CHAT_A, bays=1)
    h = await auth_headers(client, session, w)
    # 08:00 — до открытия СТО (09:00); клиентский виджет такое время не покажет, мастеру можно
    assert (await client.post(f"{BASE}/quick", json=quick_payload(w, "08:00"), headers=h)).status_code == 201
    # в воскресенье (выходной) тоже можно
    sunday = next_weekday(6)
    r = await client.post(f"{BASE}/quick", json=quick_payload(w, "10:00", date=sunday.isoformat()), headers=h)
    assert r.status_code == 201
    # а пересечение — нет: 08:15 накладывается на 08:00–08:30
    assert (await client.post(f"{BASE}/quick", json=quick_payload(w, "08:15"), headers=h)).status_code == 409
    # стык 08:30 допустим
    assert (await client.post(f"{BASE}/quick", json=quick_payload(w, "08:30"), headers=h)).status_code == 201


async def test_quick_booking_explicit_bay(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    r = await client.post(f"{BASE}/quick", json=quick_payload(w, work_bay_id=str(w.bays[1].id)), headers=h)
    assert r.status_code == 201 and r.json()["work_bay"]["id"] == str(w.bays[1].id)
    # этот же пост занят → 409, хотя первый свободен: явный выбор не «уплывает» на другой пост
    r = await client.post(f"{BASE}/quick", json=quick_payload(w, work_bay_id=str(w.bays[1].id)), headers=h)
    assert r.status_code == 409


async def test_quick_booking_rejects_past_date_and_bad_input(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    yesterday = (dt.date.today() - dt.timedelta(days=2)).isoformat()
    assert (await client.post(f"{BASE}/quick", json=quick_payload(w, date=yesterday), headers=h)).status_code == 422
    assert (await client.post(f"{BASE}/quick", json=quick_payload(w, client_phone="123"), headers=h)).status_code == 422
    assert (await client.post(f"{BASE}/quick", json=quick_payload(w, client_name="Я"), headers=h)).status_code == 422
    assert (await client.post(f"{BASE}/quick", json=quick_payload(w, car_brand_model="X"), headers=h)).status_code == 422


async def test_quick_booking_needs_only_service_and_time(session, client, fake_bot):
    # клиент «с улицы»: мастер не набирает ни имя, ни телефон, ни авто
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    minimal = {"service_id": str(w.s30.id), "date": DAY.isoformat(), "time": "10:00"}

    r = await client.post(f"{BASE}/quick", json=minimal, headers=h)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["client_name"] == "Клиент с улицы"
    assert body["client_phone"] is None and body["car_brand_model"] is None and body["car_plate"] is None

    # пустые строки из формы — то же самое, что «не указано»
    blank = {**minimal, "time": "11:00", "client_name": "  ", "client_phone": " ", "car_brand_model": ""}
    r = await client.post(f"{BASE}/quick", json=blank, headers=h)
    assert r.status_code == 201, r.text
    assert (r.json()["client_name"], r.json()["client_phone"], r.json()["car_brand_model"]) == ("Клиент с улицы", None, None)

    saved = (await session.scalars(select(Booking).order_by(Booking.start_time))).all()
    assert [(b.client_phone, b.car_brand_model) for b in saved] == [(None, None), (None, None)]

    # запись без телефона и авто видна в списке дня и в расписании бота
    day = DAY.isoformat()
    listed = await client.get(BASE, params={"from_date": day, "to_date": day}, headers=h)
    assert listed.status_code == 200 and len(listed.json()) == 2


async def test_public_widget_still_requires_phone_and_car(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    base = {"service_id": str(w.s30.id), "date": DAY.isoformat(), "time": "10:00", "client_name": "Болат"}
    r = await client.post("/api/v1/public/test-sto/book", json={**base, "car_brand_model": "Kia Rio"})
    assert r.status_code == 422
    r = await client.post("/api/v1/public/test-sto/book", json={**base, "client_phone": "+7 701 123 45 67"})
    assert r.status_code == 422


async def test_quick_booking_requires_auth(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    assert (await client.post(f"{BASE}/quick", json=quick_payload(w))).status_code == 401


async def test_quick_booking_parallel_never_double_books(session, client):
    w = await make_world(session, chat_id=CHAT_A, bays=2)
    h = await auth_headers(client, session, w)
    results = await asyncio.gather(
        *[client.post(f"{BASE}/quick", json=quick_payload(w), headers=h) for _ in range(12)]
    )
    codes = sorted(r.status_code for r in results)
    assert codes == [201, 201] + [409] * 10
    rows = (await session.scalars(select(Booking))).all()
    assert len(rows) == 2 and {b.work_bay_id for b in rows} == {b.id for b in w.bays}


# ───────────────────────────── смена статуса ─────────────────────────────


async def test_status_flow_and_invalid_transitions(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    b = await make_booking(session, w, start=local_dt(DAY, "10:00"))
    h = await auth_headers(client, session, w)
    url = f"{BASE}/{b.id}/status"

    r = await client.patch(url, json={"status": "confirmed"}, headers=h)
    assert r.status_code == 200 and r.json()["status"] == "confirmed"
    r = await client.patch(url, json={"status": "completed"}, headers=h)
    assert r.status_code == 200 and r.json()["status"] == "completed"
    # из completed никуда; в pending вернуть нельзя
    r = await client.patch(url, json={"status": "cancelled"}, headers=h)
    assert r.status_code == 409 and r.json()["code"] == "invalid_transition"
    assert (await client.patch(url, json={"status": "pending"}, headers=h)).status_code == 409
    assert (await client.patch(url, json={"status": "nonsense"}, headers=h)).status_code == 422


async def test_cancel_frees_the_slot(session, client):
    w = await make_world(session, chat_id=CHAT_A, bays=1)
    b = await make_booking(session, w, start=local_dt(DAY, "10:00"), status=BookingStatus.CONFIRMED)
    h = await auth_headers(client, session, w)
    assert (await client.patch(f"{BASE}/{b.id}/status", json={"status": "cancelled"}, headers=h)).status_code == 200
    assert (await client.post(f"{BASE}/quick", json=quick_payload(w), headers=h)).status_code == 201


async def test_status_change_refreshes_telegram_message(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    b = await make_booking(session, w, start=local_dt(DAY, "10:00"), tg_message_id=777)
    bot = FakeBot()
    telegram.bot = bot
    try:
        h = await auth_headers(client, session, w)
        await client.patch(f"{BASE}/{b.id}/status", json={"status": "confirmed"}, headers=h)
    finally:
        telegram.bot = None
    assert len(bot.edited) == 1 and bot.edited[0]["message_id"] == 777
    assert "Подтверждена" in bot.edited[0]["text"]


async def test_unknown_booking_is_404(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    r = await client.patch(f"{BASE}/{uuid.uuid4()}/status", json={"status": "confirmed"}, headers=h)
    assert r.status_code == 404


# ───────────────────────────── изоляция СТО A / СТО B ─────────────────────────────


async def test_tenant_isolation(session, client):
    a = await make_world(session, slug="sto-a", chat_id=CHAT_A)
    b = await make_world(session, slug="sto-b", chat_id=CHAT_B, bays=1)
    a_booking = await make_booking(session, a, start=local_dt(DAY, "10:00"), client_name="Клиент-А")
    b_booking = await make_booking(session, b, start=local_dt(DAY, "10:00"), client_name="Клиент-Б")
    ha = await auth_headers(client, session, a)
    day = DAY.isoformat()

    # список: админ A видит только своё
    rows = (await client.get(BASE, params={"from_date": day, "to_date": day}, headers=ha)).json()
    assert [x["id"] for x in rows] == [str(a_booking.id)]
    assert "Клиент-Б" not in str(rows)

    # фильтр по чужому посту не «пробивает» изоляцию
    r = await client.get(BASE, params={"from_date": day, "to_date": day, "work_bay_id": str(b.bays[0].id)}, headers=ha)
    assert r.json() == []

    # смена статуса чужой записи: 404 (не 403 — существование не раскрываем), статус не изменился
    r = await client.patch(f"{BASE}/{b_booking.id}/status", json={"status": "confirmed"}, headers=ha)
    assert r.status_code == 404
    await session.refresh(b_booking)
    assert b_booking.status == BookingStatus.PENDING

    # Quick Booking с чужой услугой и чужим постом
    r = await client.post(f"{BASE}/quick", json=quick_payload(a, service_id=str(b.s30.id)), headers=ha)
    assert r.status_code == 404
    r = await client.post(f"{BASE}/quick", json=quick_payload(a, work_bay_id=str(b.bays[0].id)), headers=ha)
    assert r.status_code == 404
    assert (await session.scalars(select(Booking).where(Booking.source == BookingSource.MANUAL_ADMIN))).all() == []

    # и зеркально: админ B не видит записей A
    hb = await auth_headers(client, session, b)
    rows = (await client.get(BASE, params={"from_date": day, "to_date": day}, headers=hb)).json()
    assert [x["id"] for x in rows] == [str(b_booking.id)]
    assert (
        await client.patch(f"{BASE}/{a_booking.id}/status", json={"status": "cancelled"}, headers=hb)
    ).status_code == 404


async def test_token_of_org_a_cannot_be_retargeted_to_b(session, client):
    """В JWT только sub=organization_id; никаких параметров, которыми клиент выбирал бы СТО, нет."""
    a = await make_world(session, slug="sto-a", chat_id=CHAT_A)
    b = await make_world(session, slug="sto-b", chat_id=CHAT_B)
    ha = await auth_headers(client, session, a)
    r = await client.get(
        BASE,
        params={"from_date": DAY.isoformat(), "to_date": DAY.isoformat(), "organization_id": str(b.org.id)},
        headers={**ha, "X-Organization-Id": str(b.org.id)},
    )
    me = await client.get("/api/v1/admin/auth/me", headers=ha)
    assert r.status_code == 200 and me.json()["id"] == str(a.org.id)
