"""Антифлуд без капчи: поле-ловушка в форме записи, ужесточённые лимиты, ручное подтверждение у новых СТО."""

import pytest
from pydantic import SecretStr
from sqlalchemy import func, select

from app.core.config import Settings, get_settings
from app.models import Booking, Organization
from app.services import booking_service
from tests.factories import booking_payload, make_world, next_weekday

DAY = next_weekday(2)
BOOK = "/api/v1/public/test-sto/book"
SUPER_KEY = "k" * 40


async def bookings_count(session) -> int:
    return await session.scalar(select(func.count()).select_from(Booking))


# ───────────────────────── поле-ловушка ─────────────────────────


async def test_filled_honeypot_is_rejected_and_nothing_is_created(client, session, fake_bot):
    w = await make_world(session)
    r = await client.post(BOOK, json=booking_payload(w, DAY, "10:00", user_note="http://spam.example"))
    assert r.status_code == 422 and r.json()["code"] == "invalid_request"
    assert "user_note" not in r.text and "http://spam.example" not in r.text  # без подсказки, что именно не так
    assert await bookings_count(session) == 0 and fake_bot.sent == []


@pytest.mark.parametrize("value", [None, "", "   "])
async def test_empty_honeypot_does_not_block_a_real_client(client, session, value):
    w = await make_world(session)
    r = await client.post(BOOK, json=booking_payload(w, DAY, "10:00", user_note=value))
    assert r.status_code == 201, r.text
    assert "user_note" not in r.json()


async def test_honeypot_is_checked_before_the_organization_lookup(client, session):
    # бот не должен по ответу отличать существующее СТО от несуществующего
    r = await client.post(
        "/api/v1/public/no-such-sto/book",
        json={
            "service_id": "00000000-0000-0000-0000-000000000000", "date": DAY.isoformat(), "time": "10:00",
            "client_name": "Бот", "client_phone": "+7 701 000 00 01", "car_brand_model": "Xx", "user_note": "x",
        },
    )
    assert r.status_code == 422


# ───────────────────────── лимиты ─────────────────────────


def test_default_limits(monkeypatch):
    monkeypatch.delenv("BOOKING_DAILY_LIMIT_PER_ORG", raising=False)
    s = Settings(_env_file=None)
    assert s.booking_daily_limit_per_org == 80
    assert not hasattr(s, "booking_daily_limit_per_ip")  # суточного лимита по IP нет: мобильный NAT
    assert booking_service.MAX_ACTIVE_BOOKINGS_PER_PHONE == 2


async def test_per_minute_limit_is_ten_requests_per_ip(client, session, monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_enabled", True)
    w = await make_world(session, bays=1)
    # 07:00 — вне графика (409): лимит считает запросы, а не созданные записи
    codes = [(await client.post(BOOK, json=booking_payload(w, DAY, "07:00"))).status_code for _ in range(11)]
    assert codes == [409] * 10 + [429]


async def test_third_active_booking_on_one_phone_is_refused(client, session):
    w = await make_world(session)
    phone = "+7 701 555 00 77"
    for hhmm in ("09:00", "10:00"):
        assert (await client.post(BOOK, json=booking_payload(w, DAY, hhmm, client_phone=phone))).status_code == 201
    r = await client.post(BOOK, json=booking_payload(w, DAY, "11:00", client_phone=phone))
    assert r.status_code == 409 and r.json()["code"] == "too_many_bookings"
    assert "2 активные записи" in r.json()["detail"]


# ───────────────────────── ручное подтверждение по умолчанию ─────────────────────────


async def test_organization_created_by_superadmin_confirms_manually(client, session, monkeypatch):
    monkeypatch.setattr(get_settings(), "superadmin_api_key", SecretStr(SUPER_KEY))
    r = await client.post(
        "/api/v1/superadmin/organizations",
        json={"name": "Новое СТО", "slug": "new-sto", "phone": "+7 701 555 44 33", "address": "Алматы, 1", "city": "Алматы"},
        headers={"Authorization": f"Bearer {SUPER_KEY}"},
    )
    assert r.status_code == 201, r.text
    org = await session.scalar(select(Organization).where(Organization.slug == "new-sto"))
    assert org.auto_confirm is False
    assert (await client.get("/api/v1/public/new-sto")).json()["auto_confirm"] is False


async def test_column_default_is_manual_confirmation(session):
    # значение по умолчанию на уровне БД (миграция 0011): вставка в обход ORM тоже даёт ручное подтверждение
    from sqlalchemy import text

    await session.execute(
        text(
            "INSERT INTO organizations (name, slug, phone, address, city, telegram_bind_token) "
            "VALUES ('Сырое', 'raw-sto', '+77010000009', 'адрес', 'Алматы', 'raw-token')"
        )
    )
    await session.commit()
    assert await session.scalar(text("SELECT auto_confirm FROM organizations WHERE slug = 'raw-sto'")) is False
