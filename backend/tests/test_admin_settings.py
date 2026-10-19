import asyncio
import base64
import datetime as dt
import uuid

import pytest
from sqlalchemy import select

from app.models import ACTIVE_STATUSES, Booking, BookingStatus, ScheduleException, ScheduleRule, Service, WorkBay
from tests.factories import local_dt, make_booking, make_world, next_weekday
from tests.test_admin_auth import auth_headers

A = "/api/v1/admin"
CHAT_A, CHAT_B = 555_001, 555_002
DAY = next_weekday(2)  # среда

_PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
PNG = "data:image/png;base64," + base64.b64encode(_PNG).decode()
JPEG = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff\xe0" + b"\x00" * 32).decode()
WEBP = "data:image/webp;base64," + base64.b64encode(b"RIFF\x00\x00\x00\x00WEBP" + b"\x00" * 32).decode()
BIG_PNG = "data:image/png;base64," + base64.b64encode(_PNG + b"\x00" * (400 * 1024)).decode()


def full_week(per_day: dict[int, dict] | None = None) -> dict:
    """Пн–Сб 09:00–18:00, Вс выходной; per_day={dow: {...DaySchedule}} переопределяет день."""
    per_day = per_day or {}
    days = []
    for dow in range(7):
        if dow in per_day:
            days.append({"day_of_week": dow, **per_day[dow]})
        elif dow == 6:
            days.append({"day_of_week": dow, "is_day_off": True})
        else:
            days.append({"day_of_week": dow, "windows": [{"start": "09:00", "end": "18:00"}]})
    return {"days": days}


# ═══════════════════════════════ посты ═══════════════════════════════


async def test_bays_list_create_rename_reorder(session, client):
    w = await make_world(session, chat_id=CHAT_A, bays=2)
    h = await auth_headers(client, session, w)

    r = await client.post(f"{A}/work-bays", json={"name": "  Яма   3 "}, headers=h)
    assert r.status_code == 201
    assert r.json()["name"] == "Яма 3" and r.json()["is_active"] is True
    assert r.json()["sort_order"] == 2  # в конец списка (постов 0 и 1 уже есть)
    new_id = r.json()["id"]

    r = await client.patch(f"{A}/work-bays/{new_id}", json={"name": "Яма №3", "sort_order": 0}, headers=h)
    assert r.status_code == 200 and r.json()["name"] == "Яма №3" and r.json()["sort_order"] == 0

    # sort_order 0 у «Подъемник 1» и «Яма №3» (ничья по имени), у «Подъемник 2» — 1
    names = [b["name"] for b in (await client.get(f"{A}/work-bays", headers=h)).json()]
    assert names == ["Подъемник 1", "Яма №3", "Подъемник 2"]

    assert (await client.post(f"{A}/work-bays", json={"name": " "}, headers=h)).status_code == 422
    assert (await client.patch(f"{A}/work-bays/{new_id}", json={"name": None}, headers=h)).status_code == 422
    assert (await client.patch(f"{A}/work-bays/{new_id}", json={"organization_id": "x"}, headers=h)).status_code == 422


async def test_bay_deactivation_blocked_by_future_active_booking(session, client):
    w = await make_world(session, chat_id=CHAT_A, bays=2)
    b = await make_booking(session, w, bay=0, start=local_dt(DAY, "10:00"), status=BookingStatus.CONFIRMED)
    h = await auth_headers(client, session, w)
    url = f"{A}/work-bays/{w.bays[0].id}"

    r = await client.patch(url, json={"is_active": False}, headers=h)
    assert r.status_code == 409 and r.json()["code"] == "bay_has_active_bookings"
    assert "Подъемник 1" in r.json()["detail"]
    await session.refresh(w.bays[0])
    assert w.bays[0].is_active is True

    # pending тоже блокирует
    b.status = BookingStatus.PENDING
    await session.commit()
    assert (await client.patch(url, json={"is_active": False}, headers=h)).status_code == 409

    # переименование при активных записях разрешено
    assert (await client.patch(url, json={"name": "Главный"}, headers=h)).status_code == 200

    # после отмены записи пост отключается и пропадает из слотов/автоподбора
    b.status = BookingStatus.CANCELLED
    await session.commit()
    r = await client.patch(url, json={"is_active": False}, headers=h)
    assert r.status_code == 200 and r.json()["is_active"] is False
    # архивные посты остаются в списке админки, но в конце
    listed = (await client.get(f"{A}/work-bays", headers=h)).json()
    assert [x["is_active"] for x in listed] == [True, False]


async def test_bay_deactivation_ignores_past_and_closed_bookings(session, client):
    w = await make_world(session, chat_id=CHAT_A, bays=1)
    past = dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=3)
    await make_booking(session, w, start=past, status=BookingStatus.CONFIRMED)  # давно прошла
    await make_booking(session, w, start=local_dt(DAY, "10:00"), status=BookingStatus.COMPLETED)
    await make_booking(session, w, start=local_dt(DAY, "12:00"), status=BookingStatus.REJECTED)
    h = await auth_headers(client, session, w)
    r = await client.patch(f"{A}/work-bays/{w.bays[0].id}", json={"is_active": False}, headers=h)
    assert r.status_code == 200


async def test_deactivated_bay_stops_taking_bookings_and_can_return(session, client):
    w = await make_world(session, chat_id=CHAT_A, bays=1)
    h = await auth_headers(client, session, w)
    await client.patch(f"{A}/work-bays/{w.bays[0].id}", json={"is_active": False}, headers=h)
    r = await client.get("/api/v1/public/test-sto/slots", params={"date": DAY.isoformat(), "service_id": str(w.s30.id)})
    assert r.json()["slots"] == []
    await client.patch(f"{A}/work-bays/{w.bays[0].id}", json={"is_active": True}, headers=h)
    r = await client.get("/api/v1/public/test-sto/slots", params={"date": DAY.isoformat(), "service_id": str(w.s30.id)})
    assert "10:00" in r.json()["slots"]


async def test_bay_deactivation_racing_with_booking_never_strands_a_booking(session, client):
    """Отключение поста и создание записи одновременно: активная запись на отключённом посту невозможна."""
    w = await make_world(session, chat_id=CHAT_A, bays=1)
    h = await auth_headers(client, session, w)
    quick = {
        "service_id": str(w.s30.id), "date": DAY.isoformat(), "time": "10:00",
        "client_name": "Ержан", "client_phone": "+77017654321", "car_brand_model": "Kia Rio",
    }
    bay_id = w.bays[0].id
    outcomes = set()
    for _ in range(15):
        await session.execute(Booking.__table__.delete())
        await session.execute(WorkBay.__table__.update().values(is_active=True))
        await session.commit()
        r_book, r_off = await asyncio.gather(
            client.post(f"{A}/bookings/quick", json=quick, headers=h),
            client.patch(f"{A}/work-bays/{bay_id}", json={"is_active": False}, headers=h),
        )
        session.expire_all()
        active = (await session.scalars(select(Booking).where(Booking.status.in_(ACTIVE_STATUSES)))).all()
        bay = await session.get(WorkBay, bay_id)
        assert not (active and not bay.is_active), (r_book.status_code, r_off.status_code)
        assert (r_book.status_code, r_off.status_code) in {(201, 409), (409, 200)}
        outcomes.add((r_book.status_code, r_off.status_code))
    assert outcomes  # оба допустимых исхода корректны; недопустимых нет


# ═══════════════════════════════ услуги ═══════════════════════════════


async def test_services_crud(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)

    r = await client.get(f"{A}/services", headers=h)
    assert {s["name"] for s in r.json()} == {"Замена масла", "Переобувка"}

    r = await client.post(
        f"{A}/services",
        json={"name": "Диагностика  ходовой", "price": 8000, "duration_minutes": 45, "description": "  "},
        headers=h,
    )
    assert r.status_code == 201
    body = r.json()
    assert body["name"] == "Диагностика ходовой" and body["description"] is None and body["is_active"] is True
    sid = body["id"]

    r = await client.patch(f"{A}/services/{sid}", json={"price": 9000, "description": "С подъёмником"}, headers=h)
    assert r.json()["price"] == 9000 and r.json()["description"] == "С подъёмником"
    r = await client.patch(f"{A}/services/{sid}", json={"description": None}, headers=h)  # null очищает nullable-поле
    assert r.json()["description"] is None

    # скрытая услуга: пропала из публичного виджета, осталась в админке
    r = await client.patch(f"{A}/services/{sid}", json={"is_active": False}, headers=h)
    assert r.json()["is_active"] is False
    pub = (await client.get("/api/v1/public/test-sto")).json()
    assert sid not in {s["id"] for s in pub["services"]}
    assert sid in {s["id"] for s in (await client.get(f"{A}/services", headers=h)).json()}


@pytest.mark.parametrize(
    "payload",
    [
        {"name": "A", "price": 100, "duration_minutes": 30},
        {"name": "Услуга", "price": -1, "duration_minutes": 30},
        {"name": "Услуга", "price": 100, "duration_minutes": 0},
        {"name": "Услуга", "price": 100, "duration_minutes": 721},
        {"name": "Услуга", "price": 10**9, "duration_minutes": 30},
        {"name": "Услуга", "price": 100},
        {"name": "Услуга", "price": 100, "duration_minutes": 30, "organization_id": str(uuid.uuid4())},
    ],
)
async def test_service_validation(session, client, payload):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    assert (await client.post(f"{A}/services", json=payload, headers=h)).status_code == 422


async def test_service_duration_change_keeps_existing_bookings(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    b = await make_booking(session, w, start=local_dt(DAY, "10:00"), status=BookingStatus.CONFIRMED)
    h = await auth_headers(client, session, w)
    await client.patch(f"{A}/services/{w.s30.id}", json={"duration_minutes": 90}, headers=h)
    await session.refresh(b)
    assert b.end_time - b.start_time == dt.timedelta(minutes=30)


# ═══════════════════════════════ организация ═══════════════════════════════


async def test_organization_get_and_patch_profile_settings_theme(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)

    r = await client.get(f"{A}/organization", headers=h)
    assert r.status_code == 200
    assert r.json()["slug"] == "test-sto" and r.json()["theme"] == {
        "brand": None, "radius": None, "logo_url": None, "banner_url": None,
    }

    r = await client.patch(
        f"{A}/organization",
        json={
            "name": "  Nomad   Auto Pro ",
            "phone": "8 (701) 555-44-33",
            "city": "Астана",
            "auto_confirm": True,
            "slot_step_minutes": 15,
            "pending_timeout_action": "confirm",
            "theme": {"brand": "2563EB", "radius": "round", "logo_url": "https://cdn.example.kz/logo.png"},
        },
        headers=h,
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["name"] == "Nomad Auto Pro" and body["phone"] == "+77015554433" and body["city"] == "Астана"
    assert body["auto_confirm"] is True and body["slot_step_minutes"] == 15
    assert body["theme"] == {
        "brand": "#2563eb", "radius": "round", "logo_url": "https://cdn.example.kz/logo.png", "banner_url": None,
    }

    # частичное обновление темы не стирает остальное; null сбрасывает
    r = await client.patch(f"{A}/organization", json={"theme": {"radius": None, "banner_url": "https://x.kz/b.jpg"}}, headers=h)
    assert r.json()["theme"]["brand"] == "#2563eb" and r.json()["theme"]["radius"] is None
    assert r.json()["theme"]["banner_url"] == "https://x.kz/b.jpg"
    r = await client.patch(f"{A}/organization", json={"theme": {"logo_url": ""}}, headers=h)  # пустая строка = сброс
    assert r.json()["theme"]["logo_url"] is None

    # публичный виджет получает тему в формате, который читает фронтенд, и новое название
    pub = (await client.get("/api/v1/public/test-sto")).json()
    assert pub["name"] == "Nomad Auto Pro"
    assert pub["theme"]["brand"] == "#2563eb" and pub["theme"]["bannerUrl"] == "https://x.kz/b.jpg"
    assert pub["theme"]["radius"] is None and pub["theme"]["logoUrl"] is None


@pytest.mark.parametrize(
    "payload",
    [
        {"slug": "hacked"},  # slug менять нельзя
        {"timezone": "UTC"},  # только из списка
        {"timezone": "Asia/Qyzylorda"},  # города РК убраны: весь Казахстан — Asia/Almaty
        {"timezone": "Europe/Kyiv"},
        {"timezone": None},
        {"whatsapp": "12345"},
        {"whatsapp": "+7 (701) abc"},
        {"instagram": "bad name!"},
        {"instagram": "instagram.com/p/AbCdEf"},
        {"website": "javascript:alert(1)"},
        {"website": "ftp://example.kz"},
        {"website": "https://nodot"},
        {"extra_phone": "123"},
        {"id": str(uuid.uuid4())},
        {"telegram_chat_id": 1},
        {"name": None},
        {"theme": None},
        {"phone": "123"},
        {"slot_step_minutes": 0},
        {"pending_timeout_minutes": 0},
        {"pending_timeout_action": "ignore"},
        {"theme": {"brand": "red"}},
        {"theme": {"brand": "#12345"}},
        {"theme": {"radius": "huge"}},
        {"theme": {"logo_url": "javascript:alert(1)"}},
        {"theme": {"logo_url": "http://insecure.kz/a.png"}},
        {"theme": {"logo_url": 'https://x.kz/a.png" onerror="x'}},
        {"theme": {"logo_url": "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="}},  # SVG нельзя
        {"theme": {"logo_url": "data:image/png;base64,!!!"}},
        {"theme": {"logo_url": "data:image/png;base64," + base64.b64encode(b"not a png").decode()}},  # не PNG
        {"theme": {"banner_url": BIG_PNG}},  # > 400 КБ
        {"theme": {"unknown": 1}},
    ],
)
async def test_organization_patch_validation(session, client, payload):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    assert (await client.patch(f"{A}/organization", json=payload, headers=h)).status_code == 422


async def test_organization_image_upload_roundtrip(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)

    r = await client.patch(f"{A}/organization", json={"theme": {"logo_url": PNG, "banner_url": JPEG}}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["theme"]["logo_url"] == PNG and r.json()["theme"]["banner_url"] == JPEG

    # Клиенту — ссылки на файлы (P1-2), по ним те же байты
    pub = (await client.get("/api/v1/public/test-sto")).json()
    assert (await client.get(pub["theme"]["logoUrl"])).content == base64.b64decode(PNG.split(",", 1)[1])
    assert (await client.get(pub["theme"]["bannerUrl"])).content == base64.b64decode(JPEG.split(",", 1)[1])

    r = await client.patch(f"{A}/organization", json={"theme": {"logo_url": WEBP}}, headers=h)
    assert r.status_code == 200 and r.json()["theme"]["logo_url"] == WEBP and r.json()["theme"]["banner_url"] == JPEG

    r = await client.patch(f"{A}/organization", json={"theme": {"logo_url": None, "banner_url": ""}}, headers=h)
    assert r.json()["theme"]["logo_url"] is None and r.json()["theme"]["banner_url"] is None


async def test_new_organization_confirms_manually_by_default(session, client):
    from app.models import Organization

    org = Organization(name="Новое СТО", slug="new-sto", phone="+77010000001", address="Алматы, 1", city="Алматы")
    session.add(org)
    await session.commit()
    await session.refresh(org)
    assert org.auto_confirm is False  # защита от фальшивых заявок: владелец включает автоподтверждение сам


@pytest.mark.parametrize(
    "tz",
    [
        "Asia/Almaty", "Asia/Tashkent", "Asia/Bishkek", "Europe/Moscow", "Asia/Baku",
        "Europe/Minsk", "Asia/Tbilisi", "Asia/Yerevan", "Asia/Dushanbe", "Asia/Ashgabat",
    ],
)
async def test_all_listed_timezones_accepted(session, client, tz):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    r = await client.patch(f"{A}/organization", json={"timezone": tz}, headers=h)
    assert r.status_code == 200 and r.json()["timezone"] == tz


async def test_contacts_are_normalized_exposed_publicly_and_clearable(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)

    org = (await client.get(f"{A}/organization", headers=h)).json()
    assert [org[k] for k in ("extra_phone", "whatsapp", "instagram", "website")] == [None] * 4

    r = await client.patch(
        f"{A}/organization",
        json={
            "extra_phone": "8 (702) 111-22-33",
            "whatsapp": "+7 701 123-45-67",
            "instagram": "https://www.instagram.com/nomad.auto/?hl=ru",
            "website": "nomad-auto.kz",
        },
        headers=h,
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["extra_phone"] == "+77021112233"
    assert body["whatsapp"] == "77011234567"
    assert body["instagram"] == "nomad.auto"
    assert body["website"] == "https://nomad-auto.kz"

    pub = (await client.get("/api/v1/public/test-sto")).json()
    assert pub["extra_phone"] == "+77021112233" and pub["whatsapp"] == "77011234567"
    assert pub["instagram"] == "nomad.auto" and pub["website"] == "https://nomad-auto.kz"

    # "@name" и международный номер (не +7) принимаются
    r = await client.patch(f"{A}/organization", json={"instagram": "@nomad_2", "whatsapp": "+996 555 12 34 56"}, headers=h)
    assert r.json()["instagram"] == "nomad_2" and r.json()["whatsapp"] == "996555123456"

    # пустая строка и null очищают; остальные поля не трогаются
    r = await client.patch(f"{A}/organization", json={"website": "", "instagram": None, "whatsapp": " "}, headers=h)
    assert r.status_code == 200
    assert r.json()["website"] is None and r.json()["instagram"] is None and r.json()["whatsapp"] is None
    assert r.json()["extra_phone"] == "+77021112233"


async def test_contacts_not_visible_across_organizations(session, client):
    a = await make_world(session, chat_id=CHAT_A)
    ha = await auth_headers(client, session, a)
    await client.patch(f"{A}/organization", json={"instagram": "only_a"}, headers=ha)
    b = await make_world(session, chat_id=CHAT_B, slug="other-sto")
    hb = await auth_headers(client, session, b)
    assert (await client.get(f"{A}/organization", headers=hb)).json()["instagram"] is None


async def test_timezone_change_allowed_without_upcoming_bookings(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)

    r = await client.patch(f"{A}/organization", json={"timezone": "Asia/Bishkek"}, headers=h)
    assert r.status_code == 200 and r.json()["timezone"] == "Asia/Bishkek"
    assert (await client.get("/api/v1/public/test-sto")).json()["timezone"] == "Asia/Bishkek"

    # то же значение — не смена, всегда можно
    assert (await client.patch(f"{A}/organization", json={"timezone": "Asia/Bishkek"}, headers=h)).status_code == 200


async def test_timezone_change_blocked_by_upcoming_active_booking(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    b = await make_booking(session, w, start=local_dt(DAY, "10:00"), status=BookingStatus.CONFIRMED)
    h = await auth_headers(client, session, w)

    r = await client.patch(f"{A}/organization", json={"timezone": "Asia/Bishkek", "name": "Другое имя"}, headers=h)
    assert r.status_code == 409 and r.json()["code"] == "conflict"
    org = (await client.get(f"{A}/organization", headers=h)).json()
    assert org["timezone"] == "Asia/Almaty" and org["name"] == "Nomad Auto"  # ничего не применилось

    # отменённая запись не мешает
    await client.patch(f"{A}/bookings/{b.id}/status", json={"status": "cancelled"}, headers=h)
    assert (await client.patch(f"{A}/organization", json={"timezone": "Asia/Bishkek"}, headers=h)).status_code == 200


# ═══════════════════════════════ расписание ═══════════════════════════════


async def test_schedule_get_reflects_current_rules(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    r = await client.get(f"{A}/schedule", headers=h)
    assert r.status_code == 200
    body = r.json()
    assert body["timezone"] == "Asia/Almaty" and body["exceptions"] == []
    assert [d["day_of_week"] for d in body["days"]] == list(range(7))
    assert body["days"][0] == {"day_of_week": 0, "is_day_off": False, "windows": [{"start": "09:00", "end": "18:00"}]}
    assert body["days"][6] == {"day_of_week": 6, "is_day_off": True, "windows": []}


async def test_schedule_put_lunch_break_changes_public_slots(session, client):
    w = await make_world(session, chat_id=CHAT_A, bays=1)
    h = await auth_headers(client, session, w)
    lunch = {"windows": [{"start": "14:00", "end": "18:00"}, {"start": "09:00", "end": "13:00"}]}  # порядок не важен
    r = await client.put(f"{A}/schedule", json=full_week({2: lunch}), headers=h)
    assert r.status_code == 200, r.text
    wed = r.json()["days"][2]
    assert wed["windows"] == [{"start": "09:00", "end": "13:00"}, {"start": "14:00", "end": "18:00"}]

    slots = (
        await client.get("/api/v1/public/test-sto/slots", params={"date": DAY.isoformat(), "service_id": str(w.s30.id)})
    ).json()["slots"]
    assert "12:30" in slots and "13:00" not in slots and "13:30" not in slots and "14:00" in slots


async def test_schedule_put_day_off_roundtrip(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    week = full_week({2: {"is_day_off": True}, 6: {"windows": [{"start": "10:00", "end": "15:00"}]}})
    r = await client.put(f"{A}/schedule", json=week, headers=h)
    assert r.status_code == 200
    got = (await client.get(f"{A}/schedule", headers=h)).json()["days"]
    assert got[2] == {"day_of_week": 2, "is_day_off": True, "windows": []}
    assert got[6]["windows"] == [{"start": "10:00", "end": "15:00"}]
    # в БД выходной — одна строка-выходной, без дублей
    rows = (await session.scalars(select(ScheduleRule).where(ScheduleRule.day_of_week == 2))).all()
    assert len(rows) == 1 and rows[0].is_day_off
    assert (await client.get("/api/v1/public/test-sto/slots", params={"date": DAY.isoformat(), "service_id": str(w.s30.id)})).json()["slots"] == []


@pytest.mark.parametrize(
    "bad_day",
    [
        # пересечение окон
        {"windows": [{"start": "09:00", "end": "14:00"}, {"start": "13:00", "end": "18:00"}]},
        # вложенное окно
        {"windows": [{"start": "09:00", "end": "18:00"}, {"start": "12:00", "end": "13:00"}]},
        # конец раньше начала / нулевое окно
        {"windows": [{"start": "18:00", "end": "09:00"}]},
        {"windows": [{"start": "09:00", "end": "09:00"}]},
        # рабочий день без окон
        {"windows": []},
        # выходной с окнами
        {"is_day_off": True, "windows": [{"start": "09:00", "end": "10:00"}]},
        # мусорное время
        {"windows": [{"start": "25:00", "end": "26:00"}]},
    ],
)
async def test_schedule_put_rejects_invalid_days_and_keeps_old_schedule(session, client, bad_day):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    before = (await client.get(f"{A}/schedule", headers=h)).json()["days"]
    r = await client.put(f"{A}/schedule", json=full_week({3: bad_day}), headers=h)
    assert r.status_code == 422
    assert (await client.get(f"{A}/schedule", headers=h)).json()["days"] == before  # ничего не потеряно


async def test_schedule_touching_windows_are_allowed(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    week = full_week({0: {"windows": [{"start": "09:00", "end": "13:00"}, {"start": "13:00", "end": "18:00"}]}})
    assert (await client.put(f"{A}/schedule", json=week, headers=h)).status_code == 200


async def test_schedule_put_requires_exactly_seven_unique_days(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    week = full_week()
    assert (await client.put(f"{A}/schedule", json={"days": week["days"][:6]}, headers=h)).status_code == 422
    dup = {"days": week["days"][:6] + [week["days"][0]]}
    assert (await client.put(f"{A}/schedule", json=dup, headers=h)).status_code == 422
    assert (await client.put(f"{A}/schedule", json={"days": [*week["days"], week["days"][0]]}, headers=h)).status_code == 422
    assert (await client.put(f"{A}/schedule", json={"days": [{**week["days"][0], "day_of_week": 7}]}, headers=h)).status_code == 422


async def test_schedule_put_is_atomic_under_db_failure(session, client, monkeypatch):
    """Если вставка упала посреди замены — старый график остаётся целым (транзакция откатывается)."""
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    before = (await client.get(f"{A}/schedule", headers=h)).json()["days"]

    async def boom(*_a, **_kw):
        raise RuntimeError("db down")

    monkeypatch.setattr("sqlalchemy.ext.asyncio.AsyncSession.flush", boom)
    from httpx import ASGITransport, AsyncClient

    from app.main import app

    async with AsyncClient(transport=ASGITransport(app=app, raise_app_exceptions=False), base_url="http://test") as c2:
        r = await c2.put(f"{A}/schedule", json=full_week({1: {"is_day_off": True}}), headers=h)
    assert r.status_code == 500
    monkeypatch.undo()
    assert (await client.get(f"{A}/schedule", headers=h)).json()["days"] == before


# ───────────────────────────── исключения ─────────────────────────────


async def test_exception_day_off_and_one_off_shift(session, client):
    w = await make_world(session, chat_id=CHAT_A, bays=1)
    h = await auth_headers(client, session, w)
    sunday = next_weekday(6)
    slots_url = "/api/v1/public/test-sto/slots"

    # праздник в среду
    r = await client.post(f"{A}/schedule/exceptions", json={"date": DAY.isoformat(), "reason": " Наурыз "}, headers=h)
    assert r.status_code == 201
    holiday = r.json()
    assert holiday["is_day_off"] is True and holiday["reason"] == "Наурыз" and holiday["start_time"] is None
    assert (await client.get(slots_url, params={"date": DAY.isoformat(), "service_id": str(w.s30.id)})).json()["slots"] == []

    # разовая рабочая смена в воскресенье (обычно выходной)
    r = await client.post(
        f"{A}/schedule/exceptions",
        json={"date": sunday.isoformat(), "is_day_off": False, "start_time": "10:00", "end_time": "12:00", "reason": "Акция"},
        headers=h,
    )
    assert r.status_code == 201 and r.json()["start_time"] == "10:00" and r.json()["end_time"] == "12:00"
    slots = (await client.get(slots_url, params={"date": sunday.isoformat(), "service_id": str(w.s30.id)})).json()["slots"]
    assert slots == ["10:00", "10:30", "11:00", "11:30"]

    # список: по возрастанию даты; удаление возвращает обычный график
    listed = (await client.get(f"{A}/schedule", headers=h)).json()["exceptions"]
    assert [e["date"] for e in listed] == sorted(e["date"] for e in listed) and len(listed) == 2
    assert (await client.delete(f"{A}/schedule/exceptions/{holiday['id']}", headers=h)).status_code == 204
    assert "10:00" in (await client.get(slots_url, params={"date": DAY.isoformat(), "service_id": str(w.s30.id)})).json()["slots"]
    assert (await client.delete(f"{A}/schedule/exceptions/{holiday['id']}", headers=h)).status_code == 404


async def test_one_off_shift_overrides_weekly_rules_not_adds_to_them(session, client):
    w = await make_world(session, chat_id=CHAT_A, bays=1)  # среда обычно 09:00–18:00
    h = await auth_headers(client, session, w)
    await client.post(
        f"{A}/schedule/exceptions",
        json={"date": DAY.isoformat(), "is_day_off": False, "start_time": "12:00", "end_time": "13:00"},
        headers=h,
    )
    slots = (await client.get("/api/v1/public/test-sto/slots", params={"date": DAY.isoformat(), "service_id": str(w.s30.id)})).json()["slots"]
    assert slots == ["12:00", "12:30"]


async def test_exception_duplicate_date_and_past_date(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    assert (await client.post(f"{A}/schedule/exceptions", json={"date": DAY.isoformat()}, headers=h)).status_code == 201
    r = await client.post(f"{A}/schedule/exceptions", json={"date": DAY.isoformat()}, headers=h)
    assert r.status_code == 409 and r.json()["code"] == "conflict"
    yesterday = (dt.date.today() - dt.timedelta(days=2)).isoformat()
    assert (await client.post(f"{A}/schedule/exceptions", json={"date": yesterday}, headers=h)).status_code == 422
    # после неудачного дубля сессия жива
    assert (await client.get(f"{A}/schedule", headers=h)).status_code == 200


@pytest.mark.parametrize(
    "payload",
    [
        {"is_day_off": False},  # смена без часов
        {"is_day_off": False, "start_time": "12:00", "end_time": "10:00"},
        {"is_day_off": False, "start_time": "12:00"},
        {"is_day_off": True, "start_time": "10:00", "end_time": "12:00"},  # выходной с часами
    ],
)
async def test_exception_shape_validation(session, client, payload):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    r = await client.post(f"{A}/schedule/exceptions", json={"date": DAY.isoformat(), **payload}, headers=h)
    assert r.status_code == 422


async def test_past_exceptions_not_listed(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    session.add(ScheduleException(organization_id=w.org.id, date=dt.date.today() - dt.timedelta(days=30), reason="давно"))
    await session.commit()
    h = await auth_headers(client, session, w)
    assert (await client.get(f"{A}/schedule", headers=h)).json()["exceptions"] == []


# ═══════════════════════════════ авторизация ═══════════════════════════════


@pytest.mark.parametrize(
    "method,path,body",
    [
        ("GET", "/work-bays", None),
        ("POST", "/work-bays", {"name": "X"}),
        ("PATCH", f"/work-bays/{uuid.uuid4()}", {"name": "X"}),
        ("GET", "/services", None),
        ("POST", "/services", {"name": "Xx", "price": 1, "duration_minutes": 30}),
        ("PATCH", f"/services/{uuid.uuid4()}", {"price": 1}),
        ("GET", "/organization", None),
        ("PATCH", "/organization", {"name": "Xx"}),
        ("GET", "/schedule", None),
        ("PUT", "/schedule", full_week()),
        ("POST", "/schedule/exceptions", {"date": "2030-01-01"}),
        ("DELETE", f"/schedule/exceptions/{uuid.uuid4()}", None),
    ],
)
async def test_all_settings_routes_require_auth(client, method, path, body):
    r = await client.request(method, A + path, json=body)
    assert r.status_code == 401


# ═══════════════════════════════ изоляция тенантов ═══════════════════════════════


async def test_tenant_isolation_of_settings(session, client):
    a = await make_world(session, slug="sto-a", chat_id=CHAT_A)
    b = await make_world(session, slug="sto-b", chat_id=CHAT_B, bays=1)
    b_exc = ScheduleException(organization_id=b.org.id, date=DAY, reason="Секрет Б")
    session.add(b_exc)
    await session.commit()
    ha = await auth_headers(client, session, a)

    # списки: только свои
    bays = (await client.get(f"{A}/work-bays", headers=ha)).json()
    assert {x["id"] for x in bays} == {str(x.id) for x in a.bays}
    services = (await client.get(f"{A}/services", headers=ha)).json()
    assert {x["id"] for x in services} == {str(a.s30.id), str(a.s60.id)}
    sched = (await client.get(f"{A}/schedule", headers=ha)).json()
    assert sched["exceptions"] == [] and "Секрет Б" not in str(sched)
    assert (await client.get(f"{A}/organization", headers=ha)).json()["id"] == str(a.org.id)

    # чужие объекты по id: 404 и без изменений
    r = await client.patch(f"{A}/work-bays/{b.bays[0].id}", json={"name": "Взлом", "is_active": False}, headers=ha)
    assert r.status_code == 404
    r = await client.patch(f"{A}/services/{b.s30.id}", json={"price": 1}, headers=ha)
    assert r.status_code == 404
    r = await client.delete(f"{A}/schedule/exceptions/{b_exc.id}", headers=ha)
    assert r.status_code == 404

    for obj in (b.bays[0], b.s30, b_exc):
        await session.refresh(obj)
    assert b.bays[0].name == "Подъемник 1" and b.bays[0].is_active is True
    assert b.s30.price == 12000
    assert (await session.get(ScheduleException, b_exc.id)) is not None

    # записи A: создание/изменение не задевает B (даже при совпадающих данных)
    await client.post(f"{A}/work-bays", json={"name": "Новый"}, headers=ha)
    await client.patch(f"{A}/organization", json={"name": "Только A", "theme": {"brand": "#ff0000"}}, headers=ha)
    await client.put(f"{A}/schedule", json=full_week({0: {"is_day_off": True}}), headers=ha)
    await client.post(f"{A}/schedule/exceptions", json={"date": DAY.isoformat()}, headers=ha)

    await session.refresh(b.org)
    assert b.org.name == "Nomad Auto" and b.org.theme_brand is None
    b_rules = (await session.scalars(select(ScheduleRule).where(ScheduleRule.organization_id == b.org.id))).all()
    assert len(b_rules) == 7 and not any(r.is_day_off and r.day_of_week == 0 for r in b_rules)
    b_bays = (await session.scalars(select(WorkBay).where(WorkBay.organization_id == b.org.id))).all()
    assert len(b_bays) == 1
    b_services = (await session.scalars(select(Service).where(Service.organization_id == b.org.id))).all()
    assert len(b_services) == 2
    b_excs = (await session.scalars(select(ScheduleException).where(ScheduleException.organization_id == b.org.id))).all()
    assert [e.reason for e in b_excs] == ["Секрет Б"]

    # зеркально: B видит своё
    hb = await auth_headers(client, session, b)
    assert (await client.get(f"{A}/organization", headers=hb)).json()["name"] == "Nomad Auto"
    assert len((await client.get(f"{A}/work-bays", headers=hb)).json()) == 1
    assert [e["reason"] for e in (await client.get(f"{A}/schedule", headers=hb)).json()["exceptions"]] == ["Секрет Б"]


async def test_same_date_exception_allowed_in_different_orgs(session, client):
    a = await make_world(session, slug="sto-a", chat_id=CHAT_A)
    b = await make_world(session, slug="sto-b", chat_id=CHAT_B)
    ha, hb = await auth_headers(client, session, a), await auth_headers(client, session, b)
    assert (await client.post(f"{A}/schedule/exceptions", json={"date": DAY.isoformat()}, headers=ha)).status_code == 201
    assert (await client.post(f"{A}/schedule/exceptions", json={"date": DAY.isoformat()}, headers=hb)).status_code == 201
