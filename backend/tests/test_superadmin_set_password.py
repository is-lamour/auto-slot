"""Суперадминка: ручная установка пароля и вход в кабинет любого пользователя (режим поддержки)."""

import logging
import uuid

import jwt
import pytest
from pydantic import SecretStr
from sqlalchemy import func, select

from app.core import database, security
from app.core.config import get_settings
from app.models import AdminLoginToken, User, UserRole
from app.services import auth_service
from tests.factories import PASSWORD, make_company, make_user, make_world, user_headers
from tests.test_admin_auth import VERIFY

KEY = "k" * 40
AUTH = {"Authorization": f"Bearer {KEY}"}
API = "/api/v1/superadmin"
AUTH_API = "/api/v1/admin/auth"
ME = f"{AUTH_API}/me"
LOGIN = f"{AUTH_API}/login"
NEW_PASSWORD = "Slot#7aK92xZq"


@pytest.fixture(autouse=True)
def _settings(monkeypatch):
    monkeypatch.setattr(get_settings(), "superadmin_api_key", SecretStr(KEY))
    monkeypatch.setattr(get_settings(), "jwt_secret", SecretStr("j" * 40))
    monkeypatch.setattr(get_settings(), "admin_base_url", "https://app.autoslot.kz")


class Net:
    """Сеть из двух филиалов: владелец сети, менеджер и мастер первого филиала."""


@pytest.fixture
async def net(session):
    n = Net()
    n.company = await make_company(session, name="Denso Service", slug="denso")
    n.a = await make_world(session, slug="denso-a", company_id=n.company.id)
    n.b = await make_world(session, slug="denso-b", company_id=n.company.id)
    n.owner = await make_user(session, company=n.company, role=UserRole.OWNER, full_name="Нурлан Сериков")
    n.branch_owner = await make_user(session, org=n.b.org, role=UserRole.OWNER, full_name="Владелец точки")
    n.manager = await make_user(session, org=n.a.org, role=UserRole.MANAGER, full_name="Менеджер Асет")
    n.master = await make_user(session, org=n.a.org, role=UserRole.MASTER, full_name="Мастер Ерлан")
    return n


def tok(url: str) -> str:
    return url.split("token=")[1]


def set_password_url(user) -> str:
    return f"{API}/users/{user.id}/set-password"


def login_link_url(user) -> str:
    return f"{API}/users/{user.id}/login-link"


async def fresh(user_id) -> User:
    """Строка из БД мимо identity map тестовой сессии."""
    async with database.SessionLocal() as s:
        row = await s.get(User, user_id)
        assert row is not None
        return row


async def count_tokens(user_id, purpose: str) -> int:
    async with database.SessionLocal() as s:
        return await s.scalar(
            select(func.count())
            .select_from(AdminLoginToken)
            .where(AdminLoginToken.user_id == user_id, AdminLoginToken.purpose == purpose)
        )


# ───────────────────────────── ручная установка пароля ─────────────────────────────


async def test_set_password_replaces_password_and_returns_no_content(client, session, net):
    r = await client.post(set_password_url(net.master), json={"new_password": NEW_PASSWORD}, headers=AUTH)

    assert r.status_code == 204 and r.content == b""
    assert (await client.post(LOGIN, json={"phone": net.master.phone, "password": PASSWORD})).status_code == 401
    ok = await client.post(LOGIN, json={"phone": net.master.phone, "password": NEW_PASSWORD})
    assert ok.status_code == 200
    me = (await client.get(ME, headers={"Authorization": f"Bearer {ok.json()['access_token']}"})).json()
    assert me["user"]["id"] == str(net.master.id) and me["role"] == "MASTER"


async def test_set_password_increments_token_version_and_kills_old_sessions(client, session, net):
    old_headers = user_headers(net.manager)
    assert (await client.get(ME, headers=old_headers)).status_code == 200
    before = (await fresh(net.manager.id)).token_version

    await client.post(set_password_url(net.manager), json={"new_password": NEW_PASSWORD}, headers=AUTH)

    assert (await fresh(net.manager.id)).token_version == before + 1
    assert (await client.get(ME, headers=old_headers)).status_code == 401


async def test_set_password_does_not_touch_other_users(client, session, net):
    other_headers = user_headers(net.owner)
    other_version = (await fresh(net.owner.id)).token_version

    await client.post(set_password_url(net.master), json={"new_password": NEW_PASSWORD}, headers=AUTH)

    assert (await fresh(net.owner.id)).token_version == other_version
    assert (await client.get(ME, headers=other_headers)).status_code == 200
    assert (await client.post(LOGIN, json={"phone": net.owner.phone, "password": PASSWORD})).status_code == 200


async def test_set_password_kills_pending_reset_link_and_login_links(client, session, net):
    url, _ = await auth_service.issue_password_reset(session, net.master)
    await auth_service.issue_user_token(session, net.master)  # живая ссылка входа из бота
    await session.commit()
    assert await count_tokens(net.master.id, auth_service.PURPOSE_PASSWORD_RESET) == 1

    await client.post(set_password_url(net.master), json={"new_password": NEW_PASSWORD}, headers=AUTH)

    assert await count_tokens(net.master.id, auth_service.PURPOSE_PASSWORD_RESET) == 0
    assert await count_tokens(net.master.id, auth_service.PURPOSE_LOGIN) == 0
    # старая ссылка сброса больше не может перезаписать только что заданный пароль
    stale = await client.post(f"{AUTH_API}/reset-password", json={"token": tok(url), "password": "hijacked-pass-1"})
    assert stale.status_code >= 400
    assert (await client.post(LOGIN, json={"phone": net.master.phone, "password": NEW_PASSWORD})).status_code == 200


async def test_set_password_works_for_disabled_user_and_stays_closed_until_enabled(client, session, net):
    net.master.is_active = False
    await session.commit()

    r = await client.post(set_password_url(net.master), json={"new_password": NEW_PASSWORD}, headers=AUTH)

    assert r.status_code == 204
    assert (await client.post(LOGIN, json={"phone": net.master.phone, "password": NEW_PASSWORD})).status_code == 401
    on = await client.patch(f"{API}/users/{net.master.id}", json={"is_active": True}, headers=AUTH)
    assert on.status_code == 200
    assert (await client.post(LOGIN, json={"phone": net.master.phone, "password": NEW_PASSWORD})).status_code == 200


async def test_set_password_works_for_network_and_branch_owners(client, session, net):
    for user in (net.owner, net.branch_owner):
        r = await client.post(set_password_url(user), json={"new_password": NEW_PASSWORD}, headers=AUTH)
        assert r.status_code == 204
        ok = await client.post(LOGIN, json={"phone": user.phone, "password": NEW_PASSWORD})
        assert ok.status_code == 200 and ok.json()["session"] == "persistent"


@pytest.mark.parametrize(
    "body",
    [
        {"new_password": "short"},  # < 8 символов
        {"new_password": "я" * 37},  # 74 байта в UTF-8 — больше предела bcrypt
        {"new_password": ""},
        {},
        {"new_password": NEW_PASSWORD, "is_active": False},  # лишние поля запрещены
        {"password": NEW_PASSWORD},  # старое имя поля не принимается
    ],
)
async def test_set_password_rejects_invalid_body_and_keeps_old_password(client, session, net, body):
    r = await client.post(set_password_url(net.master), json=body, headers=AUTH)

    assert r.status_code == 422
    assert (await fresh(net.master.id)).token_version == 0
    assert (await client.post(LOGIN, json={"phone": net.master.phone, "password": PASSWORD})).status_code == 200


async def test_set_password_accepts_boundary_lengths(client, session, net):
    assert (await client.post(set_password_url(net.master), json={"new_password": "a" * 8}, headers=AUTH)).status_code == 204
    assert (await client.post(set_password_url(net.master), json={"new_password": "a" * 72}, headers=AUTH)).status_code == 204
    assert (await client.post(set_password_url(net.master), json={"new_password": "a" * 73}, headers=AUTH)).status_code == 422


async def test_set_password_unknown_user_is_404(client, session, net):
    r = await client.post(f"{API}/users/{uuid.uuid4()}/set-password", json={"new_password": NEW_PASSWORD}, headers=AUTH)
    assert r.status_code == 404


async def test_set_password_requires_superadmin(client, session, net):
    body = {"new_password": NEW_PASSWORD}
    assert (await client.post(set_password_url(net.master), json=body)).status_code == 401
    assert (await client.post(set_password_url(net.master), json=body, headers=user_headers(net.owner))).status_code == 401
    assert (await client.post(LOGIN, json={"phone": net.master.phone, "password": PASSWORD})).status_code == 200


async def test_set_password_never_leaks_into_logs_or_response(client, session, net, caplog):
    with caplog.at_level(logging.DEBUG):
        r = await client.post(set_password_url(net.master), json={"new_password": NEW_PASSWORD}, headers=AUTH)

    assert NEW_PASSWORD not in r.text
    assert NEW_PASSWORD not in caplog.text
    assert "Superadmin set password" in caplog.text
    assert NEW_PASSWORD not in (await fresh(net.master.id)).password_hash  # в БД только bcrypt-хэш


# ───────────────────────────── вход в кабинет пользователя ─────────────────────────────


@pytest.mark.parametrize(
    ("who", "role", "branches"),
    [
        ("owner", "OWNER", {"denso-a", "denso-b"}),  # владелец сети видит все филиалы
        ("branch_owner", "OWNER", {"denso-b"}),
        ("manager", "MANAGER", {"denso-a"}),
        ("master", "MASTER", {"denso-a"}),
    ],
)
async def test_login_link_gives_tab_session_with_the_users_own_role_and_scope(client, session, net, who, role, branches):
    user = getattr(net, who)

    r = await client.post(login_link_url(user), headers=AUTH)

    assert r.status_code == 200, r.text
    url = r.json()["login_url"]
    assert url.startswith("https://app.autoslot.kz/admin/auth?token=") and r.json()["expires_in_minutes"] > 0
    ok = await client.post(VERIFY, json={"token": tok(url)})
    assert ok.status_code == 200, ok.text
    body = ok.json()
    assert body["session"] == "tab" and body["impersonated"] is True
    assert body["expires_in"] == get_settings().impersonation_session_hours * 3600 == 4 * 3600
    claims = jwt.decode(body["access_token"], options={"verify_signature": False}, audience=security.AUDIENCE)
    assert claims["imp"] is True and claims["sub"] == str(user.id) and claims["role"] == role

    me = (await client.get(ME, headers={"Authorization": f"Bearer {body['access_token']}"})).json()
    assert me["impersonated"] is True and me["role"] == role and me["user"]["id"] == str(user.id)
    assert {b["slug"] for b in me["branches"]} == branches


async def test_login_link_is_one_time_and_response_has_no_raw_jwt(client, session, net):
    r = await client.post(login_link_url(net.manager), headers=AUTH)

    assert set(r.json()) == {"login_url", "expires_in_minutes"}  # токена доступа в ответе нет
    token = tok(r.json()["login_url"])
    assert (await client.post(VERIFY, json={"token": token})).status_code == 200
    assert (await client.post(VERIFY, json={"token": token})).status_code == 401


async def test_login_link_does_not_touch_users_own_session_or_password(client, session, net):
    own_headers = user_headers(net.manager)
    await client.post(login_link_url(net.manager), headers=AUTH)

    assert (await client.get(ME, headers=own_headers)).json()["impersonated"] is False
    assert (await client.post(LOGIN, json={"phone": net.manager.phone, "password": PASSWORD})).status_code == 200


async def test_second_login_link_revokes_the_previous_one(client, session, net):
    first = tok((await client.post(login_link_url(net.master), headers=AUTH)).json()["login_url"])
    second = tok((await client.post(login_link_url(net.master), headers=AUTH)).json()["login_url"])

    assert (await client.post(VERIFY, json={"token": first})).status_code == 401
    assert (await client.post(VERIFY, json={"token": second})).status_code == 200


async def test_support_session_dies_on_revoke_sessions_and_on_set_password(client, session, net):
    async def enter(user) -> dict[str, str]:
        url = (await client.post(login_link_url(user), headers=AUTH)).json()["login_url"]
        access = (await client.post(VERIFY, json={"token": tok(url)})).json()["access_token"]
        headers = {"Authorization": f"Bearer {access}"}
        assert (await client.get(ME, headers=headers)).status_code == 200
        return headers

    headers = await enter(net.master)
    assert (await client.post(f"{API}/users/{net.master.id}/revoke-sessions", headers=AUTH)).status_code == 204
    assert (await client.get(ME, headers=headers)).status_code == 401

    headers = await enter(net.master)
    await client.post(set_password_url(net.master), json={"new_password": NEW_PASSWORD}, headers=AUTH)
    assert (await client.get(ME, headers=headers)).status_code == 401


async def test_login_link_for_disabled_user_is_409_and_issues_nothing(client, session, net):
    net.master.is_active = False
    await session.commit()

    r = await client.post(login_link_url(net.master), headers=AUTH)

    assert r.status_code == 409 and "отключ" in r.json()["detail"]
    assert await count_tokens(net.master.id, auth_service.PURPOSE_IMPERSONATE) == 0


async def test_login_link_for_user_of_disabled_branch_is_409(client, session, net):
    net.a.org.is_active = False
    await session.commit()

    r = await client.post(login_link_url(net.manager), headers=AUTH)

    assert r.status_code == 409 and "СТО" in r.json()["detail"]
    assert await count_tokens(net.manager.id, auth_service.PURPOSE_IMPERSONATE) == 0


async def test_login_link_for_network_owner_without_active_branches_is_409(client, session, net):
    for b in (net.a, net.b):
        b.org.is_active = False
    await session.commit()

    r = await client.post(login_link_url(net.owner), headers=AUTH)

    assert r.status_code == 409 and "филиал" in r.json()["detail"]


async def test_login_link_unknown_user_is_404(client, session, net):
    assert (await client.post(f"{API}/users/{uuid.uuid4()}/login-link", headers=AUTH)).status_code == 404


async def test_login_link_requires_superadmin(client, session, net):
    assert (await client.post(login_link_url(net.master))).status_code == 401
    assert (await client.post(login_link_url(net.master), headers=user_headers(net.owner))).status_code == 401
    assert await count_tokens(net.master.id, auth_service.PURPOSE_IMPERSONATE) == 0
