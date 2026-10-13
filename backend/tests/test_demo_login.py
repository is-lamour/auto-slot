"""POST /public/demo-login: публичный вход в демо-кабинет мастера и владельца с лендинга."""

import datetime as dt
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import func, select

from app.core.config import get_settings
from app.core.permissions import (
    BOOKINGS_CANCEL,
    BOOKINGS_READ,
    BOOKINGS_WRITE,
    CLIENTS_VIEW_PHONE,
)
from app.core.security import decode_session
from app.models import Booking, BookingStatus, User, UserRole
from app.services import demo_service
from tests.factories import (
    PASSWORD,
    make_booking,
    make_user,
    make_world,
    next_weekday,
    user_headers,
)

URL = "/api/v1/public/demo-login"
VERIFY = "/api/v1/admin/auth/verify-magic-link"
ME = "/api/v1/admin/auth/me"
DEMO_PHONE = demo_service.DEMO_USERS["owner"].phone
TUESDAY = next_weekday(1)


@pytest.fixture(autouse=True)
def demo_enabled(monkeypatch):
    monkeypatch.setattr(get_settings(), "demo_login_enabled", True)


async def seed_demo(session, **world_kwargs):
    w = await make_world(session, **world_kwargs)
    await demo_service.ensure_demo_users(session, w.org)
    await session.commit()
    return w


async def login(client, role: str) -> str:
    """demo-login -> verify-magic-link -> JWT."""
    r = await client.post(URL, json={"role": role})
    assert r.status_code == 200, r.text
    link = r.json()["login_url"]
    assert link.startswith("/admin/auth?token=")
    v = await client.post(VERIFY, json={"token": link.split("token=")[1]})
    assert v.status_code == 200, v.text
    return v.json()["access_token"]


def bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


# ───────────────────────────── включение и доступность ─────────────────────────────


async def test_disabled_flag_makes_the_endpoint_look_missing(client, session, monkeypatch):
    await seed_demo(session)
    monkeypatch.setattr(get_settings(), "demo_login_enabled", False)
    r = await client.post(URL, json={"role": "owner"})
    assert r.status_code == 404


async def test_not_seeded_demo_station_gives_503(client, session):
    await make_world(session)  # станция есть, демо-пользователей нет: эндпоинт аккаунты не создаёт
    r = await client.post(URL, json={"role": "owner"})
    assert r.status_code == 503 and r.json()["code"] == "demo_unavailable"
    assert await session.scalar(select(func.count()).select_from(User)) == 0


async def test_unknown_role_is_rejected(client, session):
    await seed_demo(session)
    assert (await client.post(URL, json={"role": "superadmin"})).status_code == 422
    assert (await client.post(URL, json={})).status_code == 422
    assert (await client.post(URL, json={"role": "owner", "org": "x"})).status_code == 422


async def test_disabled_demo_user_gives_503(client, session):
    await seed_demo(session)
    user = await session.scalar(select(User).where(User.phone == DEMO_PHONE))
    user.is_active = False
    await session.commit()
    assert (await client.post(URL, json={"role": "owner"})).status_code == 503


async def test_rate_limit_per_ip(client, session, monkeypatch):
    await seed_demo(session)
    monkeypatch.setattr(get_settings(), "rate_limit_enabled", True)
    codes = [(await client.post(URL, json={"role": "owner"})).status_code for _ in range(21)]
    assert codes[:20] == [200] * 20 and codes[20] == 429


# ───────────────────────────── сессия ─────────────────────────────


async def test_owner_session_is_a_two_hour_tab_demo_session(client, session):
    await seed_demo(session)
    r = await client.post(URL, json={"role": "owner"})
    assert r.json()["expires_in_minutes"] == 2
    v = await client.post(VERIFY, json={"token": r.json()["login_url"].split("token=")[1]})
    body = v.json()
    assert body["session"] == "tab" and body["impersonated"] is True
    assert body["expires_in"] == 2 * 3600

    claims = decode_session(body["access_token"])
    assert claims.demo and claims.impersonated and claims.is_user

    me = (await client.get(ME, headers=bearer(body["access_token"]))).json()
    assert me["role"] == "OWNER" and me["demo"] is True and me["impersonated"] is True
    assert me["user"]["full_name"] == "Демо-владелец"
    assert CLIENTS_VIEW_PHONE not in me["permissions"]  # телефоны в демо скрыты у всех


async def test_master_session_has_master_rights_only(client, session):
    await seed_demo(session)
    token = await login(client, "master")
    me = (await client.get(ME, headers=bearer(token))).json()
    assert me["role"] == "MASTER" and me["demo"] is True
    assert set(me["permissions"]) == {BOOKINGS_READ, BOOKINGS_WRITE, BOOKINGS_CANCEL}
    # роль мастера: настройки и команда закрыты и без демо-ограничений
    assert (await client.get("/api/v1/admin/team", headers=bearer(token))).status_code == 403


async def test_link_is_single_use_and_does_not_break_other_visitors(client, session):
    await seed_demo(session)
    a = (await client.post(URL, json={"role": "owner"})).json()["login_url"].split("token=")[1]
    b = (await client.post(URL, json={"role": "owner"})).json()["login_url"].split("token=")[1]
    assert a != b
    # вторая ссылка не погасила первую
    assert (await client.post(VERIFY, json={"token": a})).status_code == 200
    assert (await client.post(VERIFY, json={"token": b})).status_code == 200
    assert (await client.post(VERIFY, json={"token": a})).status_code == 401  # одноразовая


async def test_demo_user_cannot_log_in_with_a_password(client, session):
    await seed_demo(session)
    for pw in (PASSWORD, "demo", "password123"):
        r = await client.post("/api/v1/admin/auth/login", json={"phone": DEMO_PHONE, "password": pw})
        assert r.status_code == 401


async def test_revoking_sessions_kills_the_demo_jwt(client, session):
    await seed_demo(session)
    token = await login(client, "owner")
    user = await session.scalar(select(User).where(User.phone == DEMO_PHONE))
    user.token_version += 1
    await session.commit()
    assert (await client.get(ME, headers=bearer(token))).status_code == 401


# ───────────────────────────── права демо-сессии ─────────────────────────────


async def test_demo_owner_cannot_change_settings_team_or_telegram(client, session):
    w = await seed_demo(session)
    h = bearer(await login(client, "owner"))
    attempts = [
        ("PATCH", "/api/v1/admin/organization", {"name": "Взломано"}),
        ("POST", "/api/v1/admin/services", {"name": "Спам", "price": 1, "duration_minutes": 30}),
        ("PATCH", f"/api/v1/admin/services/{w.s30.id}", {"is_active": False}),
        ("PATCH", f"/api/v1/admin/work-bays/{w.bays[0].id}", {"is_active": False}),
        ("PUT", "/api/v1/admin/schedule", {"rules": []}),
        ("POST", "/api/v1/admin/schedule/exceptions", {"date": TUESDAY.isoformat(), "is_closed": True}),
        ("POST", "/api/v1/admin/team/invites", {"role": "MASTER", "phone": "+77011112233", "full_name": "Хакер"}),
        ("POST", "/api/v1/admin/auth/telegram-link", None),
    ]
    for method, path, body in attempts:
        r = await client.request(method, path, json=body, headers=h)
        assert r.status_code == 403, (method, path, r.status_code, r.text)
        assert r.json()["code"] == "demo_forbidden"
        assert r.json()["detail"] == "В демо-режиме изменение настроек недоступно"

    org = (await client.get("/api/v1/admin/organization", headers=h)).json()
    assert org["name"] == "Nomad Auto"  # ничего не изменилось
    assert (await client.get("/api/v1/admin/services", headers=h)).status_code == 200  # чтение работает


async def test_demo_session_can_change_booking_status_and_quick_book(client, session):
    w = await seed_demo(session)
    h = bearer(await login(client, "owner"))
    today = dt.datetime.now(dt.UTC).astimezone(ZoneInfo(w.org.timezone)).date()
    rows = (
        await client.get(
            "/api/v1/admin/bookings", params={"from_date": today.isoformat(), "to_date": today.isoformat()}, headers=h
        )
    ).json()
    pending = next(b for b in rows if b["status"] == "pending")

    r = await client.patch(f"/api/v1/admin/bookings/{pending['id']}/status", json={"status": "confirmed"}, headers=h)
    assert r.status_code == 200 and r.json()["status"] == "confirmed"

    q = await client.post(
        "/api/v1/admin/bookings/quick",
        json={"service_id": str(w.s30.id), "date": TUESDAY.isoformat(), "time": "10:00", "client_name": "Тест Тестов"},
        headers=h,
    )
    assert q.status_code == 201, q.text


async def test_demo_phones_are_masked_even_for_the_owner(client, session):
    w = await seed_demo(session)
    visitor = await make_booking(session, w, start=dt.datetime.combine(TUESDAY, dt.time(10), tzinfo=dt.UTC))
    h = bearer(await login(client, "owner"))
    rows = (
        await client.get(
            "/api/v1/admin/bookings",
            params={"from_date": TUESDAY.isoformat(), "to_date": TUESDAY.isoformat()},
            headers=h,
        )
    ).json()
    mine = next(b for b in rows if b["id"] == str(visitor.id))
    assert mine["client_phone_hidden"] is True
    assert mine["client_phone"] != visitor.client_phone and "•" in mine["client_phone"]


async def test_regular_sessions_are_not_restricted(client, session):
    """Ограничения привязаны к claim demo: обычный владелец и поддержка меняют настройки как раньше."""
    w = await make_world(session)
    owner = await make_user(session, role=UserRole.OWNER, org=w.org)
    h = user_headers(owner)
    r = await client.patch("/api/v1/admin/organization", json={"name": "Новое имя"}, headers=h)
    assert r.status_code == 200, r.text


# ───────────────────────────── демо-записи ─────────────────────────────


async def demo_bookings(session) -> list[Booking]:
    return list(
        await session.scalars(select(Booking).where(Booking.client_phone.like(f"{demo_service.DEMO_PHONE_PREFIX}%")))
    )


async def test_demo_login_creates_realistic_bookings_for_today_and_tomorrow_idempotently(client, session):
    await seed_demo(session, bays=3)
    await client.post(URL, json={"role": "master"})
    first = await demo_bookings(session)
    assert len(first) == 9
    assert {b.status for b in first} == {BookingStatus.PENDING, BookingStatus.CONFIRMED, BookingStatus.COMPLETED}
    assert all(b.notified_at is not None and b.source.value == "manual_admin" for b in first)  # в Telegram не уходят
    first_ids = {b.id for b in first}

    for _ in range(3):
        await client.post(URL, json={"role": "owner"})
    assert {b.id for b in await demo_bookings(session)} == first_ids  # повторные входы ничего не дублируют


async def test_processed_day_is_recreated_for_the_next_visitor(client, session):
    await seed_demo(session, bays=3)
    await client.post(URL, json={"role": "owner"})
    for b in await demo_bookings(session):
        b.status = BookingStatus.CANCELLED
    await session.commit()

    await client.post(URL, json={"role": "owner"})
    fresh = await demo_bookings(session)
    assert len(fresh) == 9
    assert any(b.status == BookingStatus.PENDING for b in fresh)
    assert not any(b.status == BookingStatus.CANCELLED for b in fresh)


async def test_visitor_bookings_are_left_alone(client, session):
    w = await seed_demo(session, bays=3)
    day_start = dt.datetime.now(dt.UTC).replace(hour=9, minute=0, second=0, microsecond=0)
    visitor = await make_booking(session, w, start=day_start + dt.timedelta(days=1))
    await client.post(URL, json={"role": "owner"})
    still = await session.scalar(select(Booking).where(Booking.id == visitor.id))
    assert still is not None and still.status == visitor.status


async def test_pending_timeout_of_demo_station_is_raised(client, session):
    w = await seed_demo(session)
    await session.refresh(w.org)
    assert w.org.pending_timeout_minutes == demo_service.DEMO_PENDING_TIMEOUT_MINUTES
