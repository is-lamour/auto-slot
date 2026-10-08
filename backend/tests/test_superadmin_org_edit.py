"""PATCH /superadmin/organizations/{id}: смена названия, slug, контактов, пояса и активности СТО."""

import pytest
from pydantic import SecretStr
from sqlalchemy import func, select

from app.bot import handlers
from app.core.config import get_settings
from app.core.security import create_access_token
from app.core.slug import RESERVED_SLUGS
from app.models import AdminLoginToken, Booking, BookingStatus, Organization
from app.services import auth_service
from tests.factories import booking_payload, local_dt, make_booking, make_world, next_weekday
from tests.test_admin_auth import VERIFY, FakeMessage as PrivateMessage

SUPER_KEY = "k" * 40
AUTH = {"Authorization": f"Bearer {SUPER_KEY}"}
ORGS = "/api/v1/superadmin/organizations"
TUESDAY = next_weekday(1)


@pytest.fixture(autouse=True)
def superadmin_on(monkeypatch):
    monkeypatch.setattr(get_settings(), "superadmin_api_key", SecretStr(SUPER_KEY))
    monkeypatch.setattr(get_settings(), "telegram_bot_username", "autoslot_bot")


def url(org) -> str:
    return f"{ORGS}/{org.id}"


async def patch(client, org, body, headers=AUTH):
    return await client.patch(url(org), json=body, headers=headers)


async def reload(session, org) -> Organization:
    await session.refresh(org)
    return org


# ───────────────────────────── успешная правка ─────────────────────────────


async def test_renames_and_changes_slug(client, session):
    w = await make_world(session, slug="nomad-auto")

    r = await patch(client, w.org, {"name": "  Denso   Service ", "slug": "denso-service"})

    assert r.status_code == 200, r.text
    body = r.json()
    assert body["name"] == "Denso Service" and body["slug"] == "denso-service"
    assert body["booking_url"].endswith("/b/denso-service")
    assert body["id"] == str(w.org.id) and body["is_active"] is True and body["telegram_linked"] is True
    org = await reload(session, w.org)
    assert (org.name, org.slug) == ("Denso Service", "denso-service")


async def test_updates_contacts_and_timezone(client, session):
    w = await make_world(session)

    r = await patch(
        client, w.org, {"address": "Астана, пр. Мангилик Ел, 5", "phone": "8 701 555 44 33", "timezone": "Asia/Tashkent"}
    )

    assert r.status_code == 200, r.text
    org = await reload(session, w.org)
    assert org.address == "Астана, пр. Мангилик Ел, 5" and org.phone == "+77015554433"
    assert org.timezone == "Asia/Tashkent"
    assert org.slug == "test-sto" and org.name == "Nomad Auto"  # непереданное не трогаем


async def test_same_slug_is_not_a_conflict_with_itself(client, session):
    w = await make_world(session, slug="nomad-auto")
    r = await patch(client, w.org, {"slug": "nomad-auto", "name": "Другое имя"})
    assert r.status_code == 200 and r.json()["slug"] == "nomad-auto"


async def test_list_reflects_the_change(client, session):
    w = await make_world(session)
    await patch(client, w.org, {"slug": "new-name", "is_active": False})

    rows = (await client.get(ORGS, headers=AUTH)).json()

    assert [(o["slug"], o["is_active"]) for o in rows] == [("new-name", False)]


async def test_links_follow_the_new_slug(client, session):
    w = await make_world(session, slug="old-name")
    await patch(client, w.org, {"slug": "new-name"})

    assert (await client.get(f"{ORGS}/old-name/links", headers=AUTH)).status_code == 404
    new = await client.get(f"{ORGS}/new-name/links", headers=AUTH)
    assert new.status_code == 200 and new.json()["booking_url"].endswith("/b/new-name")


# ───────────────────────────── slug: занятость, резерв, формат ─────────────────────────────


async def test_taken_slug_is_409_and_nothing_changes(client, session):
    a = await make_world(session, slug="first-sto")
    await make_world(session, slug="second-sto")

    r = await patch(client, a.org, {"slug": "second-sto", "name": "Не должно сохраниться"})

    assert r.status_code == 409 and r.json()["code"] == "slug_already_exists"
    org = await reload(session, a.org)
    assert (org.slug, org.name) == ("first-sto", "Nomad Auto")


@pytest.mark.parametrize("slug", sorted(RESERVED_SLUGS))
async def test_reserved_slug_is_422(client, session, slug):
    w = await make_world(session)
    r = await patch(client, w.org, {"slug": slug})
    assert r.status_code == 422
    # односимвольные `b` и `t` отсекает уже формат (минимум 3 символа), остальные — именно резерв
    assert r.json().get("code") == ("reserved_slug" if len(slug) >= 3 else None)
    assert (await reload(session, w.org)).slug == "test-sto"


def test_reserved_list_has_the_required_names():
    assert {"admin", "superadmin", "api", "auth", "public", "health", "static", "b", "t", "login", "assets"} <= RESERVED_SLUGS


@pytest.mark.parametrize(
    "slug",
    [
        "has space", "Upper-Case", "UPPER", "under_score", "dot.dot", "-leading", "trailing-", "double--dash",
        "кириллица", "emoji-😀", " padded ", "ab", "a" * 41, "", "slash/slug", "url%20enc",
    ],
)
async def test_invalid_slug_format_is_422(client, session, slug):
    w = await make_world(session)
    r = await patch(client, w.org, {"slug": slug})
    assert r.status_code == 422, slug
    assert (await reload(session, w.org)).slug == "test-sto"


@pytest.mark.parametrize("slug", ["abc", "a1b", "a" * 40, "x-1-y", "123"])
async def test_valid_slug_boundaries(client, session, slug):
    w = await make_world(session)
    r = await patch(client, w.org, {"slug": slug})
    assert r.status_code == 200 and r.json()["slug"] == slug


async def test_create_uses_the_same_slug_rules(client):
    new = {"name": "Тест", "phone": "+77015554433", "address": "Алматы, Абая 1", "city": "Алматы"}
    reserved = await client.post(ORGS, json={**new, "slug": "admin"}, headers=AUTH)
    assert reserved.status_code == 422 and reserved.json()["code"] == "reserved_slug"
    too_long = await client.post(ORGS, json={**new, "slug": "a" * 41}, headers=AUTH)
    assert too_long.status_code == 422
    ok = await client.post(ORGS, json={**new, "slug": "a" * 40}, headers=AUTH)
    assert ok.status_code == 201


# ───────────────────────────── брони переживают смену slug ─────────────────────────────


async def test_slug_change_keeps_bookings_and_switches_the_public_widget(client, session):
    w = await make_world(session, slug="nomad-auto")
    old = "/api/v1/public/nomad-auto"
    booked = await client.post(f"{old}/book", json=booking_payload(w, TUESDAY, "10:00"))
    assert booked.status_code == 201
    token = booked.json()["manage_token"]

    r = await patch(client, w.org, {"slug": "denso-service", "name": "Denso Service"})
    assert r.status_code == 200

    new = "/api/v1/public/denso-service"
    # виджет: новый адрес открывается, старый — 404
    page = await client.get(new)
    assert page.status_code == 200 and page.json()["slug"] == "denso-service"
    assert (await client.get(old)).status_code == 404
    # бронь цела и открывается по токену управления только под новым slug
    ticket = await client.get(f"{new}/bookings/{token}")
    assert ticket.status_code == 200 and ticket.json()["organization_name"] == "Denso Service"
    assert (await client.get(f"{old}/bookings/{token}")).status_code == 404
    assert await session.scalar(select(func.count()).select_from(Booking)) == 1
    # и ею можно управлять
    cancelled = await client.post(f"{new}/bookings/{token}/cancel")
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled"
    # слоты и новая запись под новым адресом тоже работают
    again = await client.post(f"{new}/book", json=booking_payload(w, TUESDAY, "10:00"))
    assert again.status_code == 201
    assert (await client.post(f"{old}/book", json=booking_payload(w, TUESDAY, "11:00"))).status_code == 404


# ───────────────────────────── часовой пояс ─────────────────────────────


async def test_timezone_change_blocked_by_active_future_booking(client, session):
    w = await make_world(session)
    await make_booking(session, w, start=local_dt(TUESDAY, "10:00"), status=BookingStatus.CONFIRMED)

    r = await patch(client, w.org, {"timezone": "Asia/Tashkent", "name": "Не сохранится"})

    assert r.status_code == 409 and "часовой пояс" in r.json()["detail"]
    org = await reload(session, w.org)
    assert (org.timezone, org.name) == ("Asia/Almaty", "Nomad Auto")


async def test_timezone_change_allowed_when_only_cancelled_bookings(client, session):
    w = await make_world(session)
    await make_booking(session, w, start=local_dt(TUESDAY, "10:00"), status=BookingStatus.CANCELLED)
    assert (await patch(client, w.org, {"timezone": "Asia/Tashkent"})).status_code == 200


async def test_same_timezone_is_allowed_with_active_bookings(client, session):
    w = await make_world(session)
    await make_booking(session, w, start=local_dt(TUESDAY, "10:00"), status=BookingStatus.CONFIRMED)
    assert (await patch(client, w.org, {"timezone": "Asia/Almaty", "name": "Новое имя"})).status_code == 200


async def test_unknown_timezone_is_422(client, session):
    w = await make_world(session)
    assert (await patch(client, w.org, {"timezone": "Mars/Olympus"})).status_code == 422


# ───────────────────────────── валидация тела ─────────────────────────────


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"name": None},
        {"slug": None},
        {"phone": None},
        {"timezone": None},
        {"is_active": None},
        {"address": None},
        {"name": "A"},
        {"name": " "},
        {"address": "ab"},
        {"phone": "123"},
        {"is_active": "maybe"},
        {"city": "Другой город"},  # city и currency суперадмин здесь не правит
        {"currency": "USD"},
        {"unknown": 1},
    ],
)
async def test_invalid_body_is_422_and_changes_nothing(client, session, body):
    w = await make_world(session)
    r = await patch(client, w.org, body)
    assert r.status_code == 422, body
    org = await reload(session, w.org)
    assert (org.name, org.slug, org.city, org.is_active) == ("Nomad Auto", "test-sto", "Алматы", True)


async def test_unknown_org_is_404_and_bad_id_is_422(client, session):
    ghost = await client.patch(f"{ORGS}/00000000-0000-0000-0000-000000000000", json={"name": "Имя"}, headers=AUTH)
    assert ghost.status_code == 404
    assert (await client.patch(f"{ORGS}/not-a-uuid", json={"name": "Имя"}, headers=AUTH)).status_code == 422


# ───────────────────────────── авторизация ─────────────────────────────


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer nope"}, {"Authorization": "Bearer " + "k" * 39}])
async def test_patch_needs_the_superadmin_key(client, session, headers):
    w = await make_world(session)
    r = await patch(client, w.org, {"slug": "hijacked", "is_active": False}, headers=headers)
    assert r.status_code == 401
    org = await reload(session, w.org)
    assert (org.slug, org.is_active) == ("test-sto", True)


async def test_patch_works_with_the_web_session_cookie(client, session):
    w = await make_world(session)
    assert (await client.post("/api/v1/superadmin/auth/login", json={"key": SUPER_KEY})).status_code == 204
    r = await client.patch(url(w.org), json={"name": "Через cookie"})
    assert r.status_code == 200 and r.json()["name"] == "Через cookie"


async def test_patch_is_404_when_superadmin_is_disabled(client, session, monkeypatch):
    w = await make_world(session)
    monkeypatch.setattr(get_settings(), "superadmin_api_key", None)
    monkeypatch.setattr(get_settings(), "admin_base_url", "https://autoslot.kz")
    assert (await patch(client, w.org, {"name": "Имя"})).status_code == 404


async def test_master_cannot_change_slug_through_admin_settings(client, session):
    w = await make_world(session)
    token, _ = create_access_token(w.org.id)
    r = await client.patch("/api/v1/admin/organization", json={"slug": "hijacked"}, headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 422
    assert (await reload(session, w.org)).slug == "test-sto"


# ───────────────────────────── деактивация ─────────────────────────────


async def test_inactive_org_is_404_in_the_public_api_but_keeps_its_data(client, session):
    w = await make_world(session)
    base = "/api/v1/public/test-sto"
    booked = await client.post(f"{base}/book", json=booking_payload(w, TUESDAY, "10:00"))
    token = booked.json()["manage_token"]
    assert (await patch(client, w.org, {"is_active": False})).status_code == 200

    sid = str(w.s30.id)
    assert (await client.get(base)).status_code == 404
    assert (await client.get(f"{base}/slots", params={"date": TUESDAY.isoformat(), "service_id": sid})).status_code == 404
    assert (
        await client.get(f"{base}/slots/range", params={"from": TUESDAY.isoformat(), "service_id": sid})
    ).status_code == 404
    assert (await client.post(f"{base}/book", json=booking_payload(w, TUESDAY, "11:00"))).status_code == 404
    assert (await client.get(f"{base}/bookings/{token}")).status_code == 404
    assert (await client.post(f"{base}/bookings/{token}/cancel")).status_code == 404
    # данные на месте
    assert await session.scalar(select(func.count()).select_from(Booking)) == 1
    assert (await reload(session, w.org)).telegram_chat_id is not None


async def test_reactivation_restores_the_widget_and_tickets(client, session):
    w = await make_world(session)
    base = "/api/v1/public/test-sto"
    token = (await client.post(f"{base}/book", json=booking_payload(w, TUESDAY, "10:00"))).json()["manage_token"]
    await patch(client, w.org, {"is_active": False})
    assert (await client.get(base)).status_code == 404

    assert (await patch(client, w.org, {"is_active": True})).json()["is_active"] is True

    assert (await client.get(base)).status_code == 200
    assert (await client.get(f"{base}/bookings/{token}")).status_code == 200


async def test_inactive_org_blocks_master_login_and_live_sessions(client, session):
    w = await make_world(session)
    link_token, _ = await auth_service.issue_magic_token(session, w.org)
    await session.commit()
    jwt, _ = create_access_token(w.org.id)
    bearer = {"Authorization": f"Bearer {jwt}"}
    assert (await client.get("/api/v1/admin/auth/me", headers=bearer)).status_code == 200

    await patch(client, w.org, {"is_active": False})

    assert (await client.get("/api/v1/admin/auth/me", headers=bearer)).status_code == 401
    assert (await client.post(VERIFY, json={"token": link_token})).status_code == 401
    # после включения: прежний JWT снова действует
    await patch(client, w.org, {"is_active": True})
    assert (await client.get("/api/v1/admin/auth/me", headers=bearer)).status_code == 200


async def test_inactive_org_gets_no_login_link_from_bot_or_superadmin(client, session):
    w = await make_world(session, owner_telegram_id=777_001)
    await patch(client, w.org, {"is_active": False})

    msg = PrivateMessage(777_001)
    await handlers.cmd_login(msg)
    assert "отключён" in msg.answers[0]["text"] and "token=" not in msg.answers[0]["text"]

    r = await client.post(f"{ORGS}/test-sto/login-link", headers=AUTH)
    assert r.status_code == 409
    assert await session.scalar(select(func.count()).select_from(AdminLoginToken)) == 0


async def test_new_orgs_are_active_by_default(client):
    new = {"name": "Тест", "slug": "fresh-sto", "phone": "+77015554433", "address": "Алматы, Абая 1", "city": "Алматы"}
    assert (await client.post(ORGS, json=new, headers=AUTH)).status_code == 201
    assert (await client.get(ORGS, headers=AUTH)).json()[0]["is_active"] is True
    assert (await client.get("/api/v1/public/fresh-sto")).status_code == 200
