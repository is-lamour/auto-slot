"""Вход сотрудника по телефону и паролю, JWT v2 и мгновенный отзыв сессии."""

import datetime as dt

import jwt
import pytest

from app.core import security
from app.core.config import get_settings
from app.core.errors import RateLimited, Unauthorized
from app.models import UserRole
from app.services import auth_service
from tests.factories import PASSWORD, make_company, make_user, make_world, user_headers

LOGIN = "/api/v1/admin/auth/login"
ME = "/api/v1/admin/auth/me"
BOOKINGS = "/api/v1/admin/bookings"
DAY = {"from_date": "2030-01-14", "to_date": "2030-01-14"}


async def login(client, phone, password=PASSWORD):
    return await client.post(LOGIN, json={"phone": phone, "password": password})


async def test_login_issues_jwt_with_identity_claims(client, session):
    w = await make_world(session)
    user = await make_user(session, role=UserRole.MANAGER, org=w.org, phone="+77021112233")

    r = await login(client, "8 702 111 22 33")

    assert r.status_code == 200, r.text
    body = r.json()
    assert body["token_type"] == "bearer" and body["expires_in"] > 0
    claims = jwt.decode(body["access_token"], options={"verify_signature": False}, audience=security.AUDIENCE)
    assert claims["sub"] == str(user.id) and claims["v"] == 2 and claims["role"] == "MANAGER"
    assert claims["organization_id"] == str(w.org.id) and claims["company_id"] is None
    assert (await client.get(BOOKINGS, params=DAY, headers={"Authorization": f"Bearer {body['access_token']}"})).status_code == 200


async def test_password_is_stored_hashed(client, session):
    w = await make_world(session)
    user = await make_user(session, org=w.org)
    assert user.password_hash != PASSWORD and user.password_hash.startswith("$2")


@pytest.mark.parametrize(
    "phone,password",
    [("+77029999999", PASSWORD), ("+77021112233", "wrong-password"), ("не телефон", PASSWORD), ("123", PASSWORD)],
)
async def test_any_failure_looks_the_same(client, session, phone, password):
    w = await make_world(session)
    await make_user(session, org=w.org, phone="+77021112233")

    r = await login(client, phone, password)

    assert r.status_code == 401
    assert r.json()["detail"] == auth_service.INVALID_CREDENTIALS


async def test_deactivated_user_cannot_log_in_and_message_is_not_special(client, session):
    w = await make_world(session)
    await make_user(session, org=w.org, phone="+77021112233", is_active=False)
    r = await login(client, "+77021112233")
    assert r.status_code == 401 and r.json()["detail"] == auth_service.INVALID_CREDENTIALS


async def test_user_of_inactive_station_cannot_log_in(client, session):
    w = await make_world(session, is_active=False)
    await make_user(session, org=w.org, phone="+77021112233")
    assert (await login(client, "+77021112233")).status_code == 401


async def test_company_owner_without_active_branches_cannot_log_in(client, session):
    company = await make_company(session)
    w = await make_world(session, company_id=company.id, is_active=False)
    await make_user(session, company=company, phone="+77021112233")
    assert (await login(client, "+77021112233")).status_code == 401
    del w


async def test_failed_attempts_per_phone_are_throttled(session, monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_enabled", True)
    w = await make_world(session)
    await make_user(session, org=w.org, phone="+77021112233")

    for _ in range(10):
        with pytest.raises(Unauthorized):
            await auth_service.login_with_password(session, "+77021112233", "bad-password")
    # Даже верный пароль после серии неудач не принимается, пока не пройдёт окно
    with pytest.raises(RateLimited):
        await auth_service.login_with_password(session, "+77021112233", PASSWORD)


# ───────────────────────────── мгновенный отзыв ─────────────────────────────


async def test_dismissed_user_session_is_revoked_immediately(client, session):
    w = await make_world(session)
    user = await make_user(session, role=UserRole.MASTER, org=w.org)
    headers = user_headers(user)
    assert (await client.get(BOOKINGS, params=DAY, headers=headers)).status_code == 200

    user.is_active = False
    await session.commit()

    assert (await client.get(BOOKINGS, params=DAY, headers=headers)).status_code == 401
    assert (await client.get(ME, headers=headers)).status_code == 401


async def test_deactivated_station_closes_staff_sessions(client, session):
    w = await make_world(session)
    user = await make_user(session, role=UserRole.MANAGER, org=w.org)
    w.org.is_active = False
    await session.commit()
    assert (await client.get(BOOKINGS, params=DAY, headers=user_headers(user))).status_code == 401


async def test_permission_change_applies_without_new_token(client, session):
    """Права читаются из БД на каждый запрос: сменили список прав — действует сразу, без нового входа."""
    w = await make_world(session)
    user = await make_user(session, role=UserRole.MANAGER, org=w.org)
    headers = user_headers(user)
    assert (await client.get("/api/v1/admin/schedule", headers=headers)).status_code == 200

    user.permissions = ["bookings:read", "bookings:write"]
    await session.commit()

    assert (await client.get("/api/v1/admin/schedule", headers=headers)).status_code == 403


async def test_expired_user_token_is_rejected(client, session):
    w = await make_world(session)
    user = await make_user(session, org=w.org)
    token, _ = security.create_user_token(
        user.id, role="OWNER", company_id=None, organization_id=w.org.id,
        now=dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=31),
    )
    assert (await client.get(ME, headers={"Authorization": f"Bearer {token}"})).status_code == 401


async def test_user_token_is_not_a_superadmin_token(client, session):
    w = await make_world(session)
    user = await make_user(session, org=w.org)
    r = await client.get("/api/v1/superadmin/organizations", headers=user_headers(user))
    assert r.status_code in (401, 404)


# ───────────────────────────── /me ─────────────────────────────


async def test_me_for_staff_user(client, session):
    w = await make_world(session)
    user = await make_user(session, role=UserRole.MASTER, org=w.org, full_name="Руслан")

    r = await client.get(ME, headers=user_headers(user))

    assert r.status_code == 200
    body = r.json()
    assert body["id"] == str(w.org.id) and body["role"] == "MASTER" and body["company"] is None
    assert body["user"]["full_name"] == "Руслан" and body["user"]["role"] == "MASTER"
    assert [b["id"] for b in body["branches"]] == [str(w.org.id)]
    assert "password_hash" not in r.text


async def test_me_for_telegram_session_is_owner_without_user(client, session):
    from tests.test_admin_auth import auth_headers

    w = await make_world(session)
    r = await client.get(ME, headers=await auth_headers(client, session, w))
    body = r.json()
    assert r.status_code == 200 and body["role"] == "OWNER" and body["user"] is None
    assert [b["id"] for b in body["branches"]] == [str(w.org.id)]
