"""Валюта СТО, часовые пояса СНГ, телефоны региона, подбор значений по коду страны."""

import pytest
from sqlalchemy import select

from app.core.config import get_settings
from app.core.phone import format_phone, normalize_phone
from app.core.regions import ALLOWED_TIMEZONES, CURRENCIES, region_for_phone
from app.models import Organization
from pydantic import SecretStr
from tests.factories import make_world
from tests.test_admin_auth import auth_headers
from tests.test_admin_settings import A, CHAT_A

SUPER_KEY = "k" * 40
URL = "/api/v1/superadmin/organizations"
AUTH = {"Authorization": f"Bearer {SUPER_KEY}"}
NEW_ORG = {
    "name": "Тест Сервис",
    "slug": "test-servis",
    "phone": "+7 701 555 44 33",
    "address": "Алматы, ул. Абая, 1",
    "city": "Алматы",
}


@pytest.fixture
def superadmin_on(monkeypatch):
    monkeypatch.setattr(get_settings(), "superadmin_api_key", SecretStr(SUPER_KEY))


# ─────────────── справочники ───────────────


def test_thirteen_currencies_and_ten_timezones():
    assert set(CURRENCIES) == {"KZT", "RUB", "KGS", "UZS", "BYN", "AZN", "GEL", "AMD", "TJS", "MDL", "TMT", "USD", "EUR"}
    assert len(ALLOWED_TIMEZONES) == 10 and len(set(ALLOWED_TIMEZONES)) == 10
    for tz in ("Europe/Minsk", "Asia/Tbilisi", "Asia/Yerevan", "Asia/Dushanbe", "Asia/Ashgabat"):
        assert tz in ALLOWED_TIMEZONES


@pytest.mark.parametrize(
    "phone, currency, tz",
    [
        ("+77011234567", "KZT", "Asia/Almaty"),
        ("+996555123456", "KGS", "Asia/Bishkek"),
        ("+998901234567", "UZS", "Asia/Tashkent"),
        ("+375291234567", "BYN", "Europe/Minsk"),
        ("+992931234567", "TJS", "Asia/Dushanbe"),
        ("+994501234567", "AZN", "Asia/Baku"),
        ("+995555123456", "GEL", "Asia/Tbilisi"),
        ("+37477123456", "AMD", "Asia/Yerevan"),
        ("+37369123456", "MDL", "Asia/Almaty"),  # пояса Кишинёва в списке нет (летнее время) -> по умолчанию
        ("+99365123456", "TMT", "Asia/Ashgabat"),
        ("+12025550100", "KZT", "Asia/Almaty"),  # неизвестная страна
    ],
)
def test_region_for_phone(phone, currency, tz):
    assert region_for_phone(phone) == (currency, tz)


# ─────────────── телефоны ───────────────


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("+375 29 123 45 67", "+375291234567"),
        ("+992 93 123 45 67", "+992931234567"),
        ("+994 50 123 45 67", "+994501234567"),
        ("+995 555 12 34 56", "+995555123456"),
        ("+374 77 123 456", "+37477123456"),
        ("+373 69 123 456", "+37369123456"),
        ("+993 65 123456", "+99365123456"),
    ],
)
def test_normalize_cis_countries(raw, expected):
    assert normalize_phone(raw) == expected


@pytest.mark.parametrize(
    "raw", ["+375 29 123 45", "+375 29 123 45 678", "+374 77 123 45", "+374 77 123 4567", "+993 65 12345", "+995 555 12 34 5"]
)
def test_cis_countries_have_fixed_length(raw):
    with pytest.raises(ValueError):
        normalize_phone(raw)


@pytest.mark.parametrize(
    "phone, shown",
    [
        ("+375291234567", "+375 29 123 45 67"),
        ("+992931234567", "+992 93 123 45 67"),
        ("+994501234567", "+994 50 123 45 67"),
        ("+995555123456", "+995 555 12 34 56"),
        ("+37477123456", "+374 77 123 456"),
        ("+37369123456", "+373 69 123 456"),
        ("+99365123456", "+993 65 123456"),
    ],
)
def test_format_cis_phones(phone, shown):
    assert format_phone(phone) == shown


# ─────────────── валюта в админке и публичном API ───────────────


async def test_default_currency_is_kzt_and_public_api_exposes_it(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    assert (await client.get(f"{A}/organization", headers=h)).json()["currency"] == "KZT"
    assert (await client.get("/api/v1/public/test-sto")).json()["currency"] == "KZT"


@pytest.mark.parametrize("currency", ["KZT", "RUB", "KGS", "UZS", "BYN", "AZN", "GEL", "AMD", "TJS", "MDL", "TMT", "USD", "EUR"])
async def test_every_currency_can_be_selected(session, client, currency):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    r = await client.patch(f"{A}/organization", json={"currency": currency}, headers=h)
    assert r.status_code == 200 and r.json()["currency"] == currency
    assert (await client.get("/api/v1/public/test-sto")).json()["currency"] == currency


@pytest.mark.parametrize("payload", [{"currency": "XXX"}, {"currency": "kzt"}, {"currency": ""}, {"currency": None}, {"currency": 1}])
async def test_unknown_currency_is_rejected(session, client, payload):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    assert (await client.patch(f"{A}/organization", json=payload, headers=h)).status_code == 422


async def test_currency_change_does_not_touch_prices_or_need_empty_calendar(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    r = await client.patch(f"{A}/organization", json={"currency": "USD"}, headers=h)
    assert r.status_code == 200
    prices = {s["price"] for s in (await client.get("/api/v1/public/test-sto")).json()["services"]}
    assert prices == {12000, 14000}


async def test_service_price_limit_is_100_million(session, client):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    base = {"name": "Капремонт двигателя", "duration_minutes": 60}
    ok = await client.post(f"{A}/services", json={**base, "price": 100_000_000}, headers=h)
    assert ok.status_code == 201 and ok.json()["price"] == 100_000_000
    too_much = await client.post(f"{A}/services", json={**base, "price": 100_000_001}, headers=h)
    assert too_much.status_code == 422
    patched = await client.patch(f"{A}/services/{ok.json()['id']}", json={"price": 100_000_001}, headers=h)
    assert patched.status_code == 422


# ─────────────── часовые пояса ───────────────


@pytest.mark.parametrize("tz", ALLOWED_TIMEZONES)
async def test_every_cis_timezone_is_accepted(session, client, tz):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    r = await client.patch(f"{A}/organization", json={"timezone": tz}, headers=h)
    assert r.status_code == 200 and r.json()["timezone"] == tz


@pytest.mark.parametrize("tz", ["Europe/Chisinau", "Europe/Kyiv", "Asia/Samarkand", "UTC", "Asia/Qyzylorda"])
async def test_timezones_outside_the_list_are_rejected(session, client, tz):
    w = await make_world(session, chat_id=CHAT_A)
    h = await auth_headers(client, session, w)
    assert (await client.patch(f"{A}/organization", json={"timezone": tz}, headers=h)).status_code == 422


# ─────────────── superadmin: значения по умолчанию из телефона ───────────────


@pytest.mark.parametrize(
    "phone, currency, tz",
    [
        ("+7 701 555 44 33", "KZT", "Asia/Almaty"),
        ("8 701 555 44 33", "KZT", "Asia/Almaty"),
        ("+996 555 123 456", "KGS", "Asia/Bishkek"),
        ("+375 29 123 45 67", "BYN", "Europe/Minsk"),
        ("+995 555 12 34 56", "GEL", "Asia/Tbilisi"),
        ("+374 77 123 456", "AMD", "Asia/Yerevan"),
    ],
)
async def test_superadmin_defaults_currency_and_timezone_from_phone(client, superadmin_on, session, phone, currency, tz):
    r = await client.post(URL, json={**NEW_ORG, "phone": phone}, headers=AUTH)
    assert r.status_code == 201, r.text
    org = await session.scalar(select(Organization).where(Organization.slug == "test-servis"))
    assert (org.currency, org.timezone) == (currency, tz)


async def test_superadmin_explicit_values_win_over_phone(client, superadmin_on, session):
    r = await client.post(
        URL, json={**NEW_ORG, "currency": "RUB", "timezone": "Europe/Moscow"}, headers=AUTH
    )
    assert r.status_code == 201, r.text
    org = await session.scalar(select(Organization).where(Organization.slug == "test-servis"))
    assert (org.currency, org.timezone) == ("RUB", "Europe/Moscow")


@pytest.mark.parametrize("patch", [{"currency": "XXX"}, {"timezone": "Europe/Kyiv"}, {"currency": None, "timezone": "UTC"}])
async def test_superadmin_rejects_bad_currency_or_timezone(client, superadmin_on, session, patch):
    r = await client.post(URL, json={**NEW_ORG, **patch}, headers=AUTH)
    assert r.status_code == 422
    assert (await session.scalars(select(Organization))).all() == []
