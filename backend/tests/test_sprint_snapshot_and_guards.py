"""Снимок услуги в записи (миграция 0010), закрытый виджет без Telegram, коды ошибок лимитов, /docs в prod."""

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text

from app.core import database
from app.core.config import get_settings
from app.main import create_app
from app.models import Booking, BookingStatus
from app.services.telegram_service import render_booking_message
from tests.factories import booking_payload, local_dt, make_booking, make_world, next_weekday
from tests.test_admin_auth import auth_headers

DAY = next_weekday(3)
PUBLIC = "/api/v1/public/test-sto"
ADMIN = "/api/v1/admin"

# ───────────────────────── снимок услуги ─────────────────────────


async def test_widget_booking_stores_snapshot_of_service_and_currency(client, session):
    w = await make_world(session, currency="RUB")
    r = await client.post(f"{PUBLIC}/book", json=booking_payload(w, DAY, "10:00", service=w.s60))
    assert r.status_code == 201, r.text
    assert r.json()["currency"] == "RUB"

    saved = (await session.scalars(select(Booking))).one()
    assert (saved.service_name, saved.price, saved.currency, saved.duration_min) == ("Переобувка", 14000, "RUB", 60)


async def test_ticket_keeps_price_name_and_currency_after_the_price_list_changes(client, session):
    w = await make_world(session)
    h = await auth_headers(client, session, w)
    token = (await client.post(f"{PUBLIC}/book", json=booking_payload(w, DAY, "10:00"))).json()["manage_token"]

    r = await client.patch(
        f"{ADMIN}/services/{w.s30.id}", json={"name": "Замена масла PRO", "price": 99000}, headers=h
    )
    assert r.status_code == 200
    assert (await client.patch(f"{ADMIN}/organization", json={"currency": "USD"}, headers=h)).status_code == 200

    ticket = (await client.get(f"{PUBLIC}/bookings/{token}")).json()
    assert (ticket["service_name"], ticket["service_price"], ticket["currency"]) == ("Замена масла", 12000, "KZT")
    # а новая запись берёт уже новый прайс и валюту
    fresh = (await client.post(f"{PUBLIC}/book", json=booking_payload(w, DAY, "12:00"))).json()
    assert (fresh["service_name"], fresh["service_price"], fresh["currency"]) == ("Замена масла PRO", 99000, "USD")


async def test_admin_list_history_and_quick_booking_read_the_snapshot(client, session):
    w = await make_world(session)
    h = await auth_headers(client, session, w)
    await make_booking(session, w, start=local_dt(DAY, "10:00"), status=BookingStatus.COMPLETED)
    quick = await client.post(
        f"{ADMIN}/bookings/quick",
        json={
            "service_id": str(w.s60.id), "date": DAY.isoformat(), "time": "14:00",
            "client_name": "Ержан", "client_phone": "+7 701 555 44 33", "car_brand_model": "Kia Rio",
        },
        headers=h,
    )
    assert quick.status_code == 201, quick.text
    assert quick.json()["service"] == {"id": str(w.s60.id), "name": "Переобувка", "price": 14000, "duration_minutes": 60}
    assert quick.json()["currency"] == "KZT"

    for service in (w.s30, w.s60):
        r = await client.patch(f"{ADMIN}/services/{service.id}", json={"name": "Другое", "price": 1}, headers=h)
        assert r.status_code == 200
    assert (await client.patch(f"{ADMIN}/organization", json={"currency": "EUR"}, headers=h)).status_code == 200

    day = DAY.isoformat()
    rows = (await client.get(f"{ADMIN}/bookings", params={"from_date": day, "to_date": day}, headers=h)).json()
    assert [(x["service"]["name"], x["service"]["price"], x["currency"]) for x in rows] == [
        ("Замена масла", 12000, "KZT"),
        ("Переобувка", 14000, "KZT"),
    ]
    history = await client.get(
        f"{ADMIN}/bookings", params={"from_date": day, "to_date": day, "status": "completed"}, headers=h
    )
    assert [x["service"]["name"] for x in history.json()] == ["Замена масла"]


async def test_telegram_card_uses_the_snapshot(session):
    w = await make_world(session)
    booking = await make_booking(session, w, start=local_dt(DAY, "10:00"))
    w.s30.name, w.s30.duration_minutes = "Переименовано", 120
    await session.commit()
    card = render_booking_message(await session.get(Booking, booking.id))
    assert "Услуга: Замена масла (30 мин)" in card and "Переименовано" not in card


async def test_migration_0010_columns_are_not_null():
    async with database.engine.connect() as conn:
        rows = await conn.execute(
            text(
                "SELECT column_name, is_nullable FROM information_schema.columns "
                "WHERE table_name = 'bookings' AND column_name IN ('service_name','price','currency','duration_min')"
            )
        )
        assert {name: nullable for name, nullable in rows.all()} == {
            "service_name": "NO", "price": "NO", "currency": "NO", "duration_min": "NO",
        }


# ───────────────────────── виджет закрыт без Telegram ─────────────────────────


async def test_public_org_reports_online_booking_flag(client, session):
    await make_world(session, slug="linked")
    await make_world(session, slug="unlinked", chat_id=None)
    assert (await client.get("/api/v1/public/linked")).json()["online_booking"] is True
    body = (await client.get("/api/v1/public/unlinked")).json()
    assert body["online_booking"] is False and "telegram_chat_id" not in body


async def test_booking_is_refused_until_telegram_is_linked(client, session):
    w = await make_world(session, chat_id=None)
    r = await client.post(f"{PUBLIC}/book", json=booking_payload(w, DAY, "10:00"))
    assert r.status_code == 409 and r.json()["code"] == "online_booking_unavailable"
    assert "свяжитесь по телефону" in r.json()["detail"] and w.org.phone in r.json()["detail"]
    assert (await session.scalar(select(Booking))) is None

    w.org.telegram_chat_id = 4242
    await session.commit()
    assert (await client.post(f"{PUBLIC}/book", json=booking_payload(w, DAY, "10:00"))).status_code == 201


# ───────────────────────── коды ошибок лимитов ─────────────────────────


async def test_rate_limit_errors_carry_codes(client, session, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "rate_limit_enabled", True)
    monkeypatch.setattr(settings, "booking_daily_limit_per_ip", 1)
    w = await make_world(session, bays=1)

    assert (await client.post(f"{PUBLIC}/book", json=booking_payload(w, DAY, "10:00"))).status_code == 201
    daily = await client.post(f"{PUBLIC}/book", json=booking_payload(w, DAY, "11:00"))
    assert daily.status_code == 429 and daily.json()["code"] == "daily_limit"
    assert int(daily.headers["retry-after"]) > 3600

    monkeypatch.setattr(settings, "booking_daily_limit_per_ip", 100)
    responses = [await client.post(f"{PUBLIC}/book", json=booking_payload(w, DAY, "07:00")) for _ in range(5)]
    burst = responses[-1]  # лимит 5/мин: два запроса выше + эти пять
    assert burst.status_code == 429 and burst.json()["code"] == "rate_limited" and "retry-after" in burst.headers


# ───────────────────────── Swagger/OpenAPI ─────────────────────────


@pytest.mark.parametrize("env, expected", [("prod", 404), ("dev", 200)])
async def test_docs_and_openapi_are_closed_in_prod(monkeypatch, env, expected):
    monkeypatch.setattr(get_settings(), "app_env", env)
    async with AsyncClient(transport=ASGITransport(app=create_app()), base_url="http://test") as c:
        for path in ("/docs", "/redoc", "/openapi.json"):
            assert (await c.get(path)).status_code == expected, path
