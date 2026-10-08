"""Веб-вход суперадмина: ключ меняется на httpOnly-cookie с сессией; Bearer остаётся для curl."""

import datetime as dt

import pytest
from pydantic import SecretStr

from app.core.config import get_settings
from app.core.security import create_access_token, create_superadmin_token
from tests.factories import make_world

SUPER_KEY = "k" * 40
AUTH = "/api/v1/superadmin/auth"
ORGS = "/api/v1/superadmin/organizations"
COOKIE = "autoslot_sa"


@pytest.fixture
def superadmin_on(monkeypatch):
    monkeypatch.setattr(get_settings(), "superadmin_api_key", SecretStr(SUPER_KEY))


async def login(client, key=SUPER_KEY):
    return await client.post(f"{AUTH}/login", json={"key": key})


async def test_login_sets_httponly_cookie_and_opens_the_api(client, superadmin_on, session):
    await make_world(session)
    assert (await client.get(f"{AUTH}/session")).status_code == 401
    assert (await client.get(ORGS)).status_code == 401

    r = await login(client, f"  {SUPER_KEY}\n")  # пробелы и перевод строки из буфера обмена не мешают
    assert r.status_code == 204 and r.content == b""
    cookie = r.headers["set-cookie"]
    assert cookie.startswith(f"{COOKIE}=")
    lowered = cookie.lower()
    assert "httponly" in lowered and "samesite=strict" in lowered and "path=/api/v1/superadmin" in lowered
    assert f"max-age={7 * 24 * 3600}" in lowered
    assert SUPER_KEY not in cookie  # в cookie сессия, а не сам ключ

    # дальше клиент ходит только с cookie, без Authorization
    assert (await client.get(f"{AUTH}/session")).status_code == 204
    orgs = await client.get(ORGS)
    assert orgs.status_code == 200 and [o["slug"] for o in orgs.json()] == ["test-sto"]


async def test_cookie_is_secure_in_prod_only(client, superadmin_on, monkeypatch):
    assert "secure" not in (await login(client)).headers["set-cookie"].lower()  # dev: сайт на http://localhost
    monkeypatch.setattr(get_settings(), "app_env", "prod")
    assert "; secure" in (await login(client)).headers["set-cookie"].lower()


async def test_wrong_key_gives_401_and_no_cookie(client, superadmin_on):
    for key in ("nope", "k" * 39, SUPER_KEY + "x"):
        r = await login(client, key)
        assert r.status_code == 401 and r.json()["detail"] == "Неверный ключ"
        assert "set-cookie" not in r.headers
    assert (await client.post(f"{AUTH}/login", json={})).status_code == 422
    assert (await client.get(f"{AUTH}/session")).status_code == 401


async def test_everything_is_404_when_key_not_configured(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "superadmin_api_key", None)
    monkeypatch.setattr(get_settings(), "admin_base_url", "https://autoslot.kz")  # не localhost: dev-ключа нет
    assert (await login(client)).status_code == 404
    assert (await client.get(f"{AUTH}/session")).status_code == 404


async def test_logout_clears_the_cookie(client, superadmin_on):
    await login(client)
    assert (await client.get(f"{AUTH}/session")).status_code == 204
    r = await client.post(f"{AUTH}/logout")
    assert r.status_code == 204 and f'{COOKIE}=""' in r.headers["set-cookie"]
    assert (await client.get(f"{AUTH}/session")).status_code == 401
    assert (await client.post(f"{AUTH}/logout")).status_code == 204  # повторный выход — не ошибка


async def test_bearer_key_still_works_for_scripts(client, superadmin_on):
    ok = {"Authorization": f"Bearer {SUPER_KEY}"}
    assert (await client.get(ORGS, headers=ok)).status_code == 200
    assert (await client.get(f"{AUTH}/session", headers=ok)).status_code == 204
    # неверный Bearer не «спасается» действующей cookie: заголовок проверяется первым
    await login(client)
    assert (await client.get(ORGS, headers={"Authorization": "Bearer nope"})).status_code == 401


async def test_rotating_the_key_revokes_all_sessions(client, superadmin_on, monkeypatch):
    await login(client)
    assert (await client.get(ORGS)).status_code == 200
    monkeypatch.setattr(get_settings(), "superadmin_api_key", SecretStr("n" * 40))
    assert (await client.get(ORGS)).status_code == 401
    assert (await login(client, "n" * 40)).status_code == 204
    assert (await client.get(ORGS)).status_code == 200


async def test_expired_and_foreign_tokens_are_rejected(client, superadmin_on, session):
    w = await make_world(session)
    old, _ = create_superadmin_token(SUPER_KEY, now=dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=8))
    master_jwt, _ = create_access_token(w.org.id)  # сессия мастера СТО — другая аудитория
    for token in (old, master_jwt, "garbage"):
        client.cookies.set(COOKIE, token, path="/api/v1/superadmin")
        assert (await client.get(ORGS)).status_code == 401
        client.cookies.clear()


async def test_superadmin_session_does_not_open_a_master_panel(client, superadmin_on, session):
    await make_world(session)
    token, _ = create_superadmin_token(SUPER_KEY)
    r = await client.get("/api/v1/admin/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 401


async def test_login_has_its_own_strict_rate_limit(client, superadmin_on, monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_enabled", True)
    codes = [(await login(client, "nope")).status_code for _ in range(6)]
    assert codes == [401] * 5 + [429]
    # перебор на входе не блокирует остальной API (у него свой счётчик)
    assert (await client.get(ORGS, headers={"Authorization": f"Bearer {SUPER_KEY}"})).status_code == 200


async def test_public_config_exposes_only_the_bot_username(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "telegram_bot_username", "autoslot_bot")
    r = await client.get("/api/v1/public-config")
    assert r.status_code == 200 and r.json() == {"telegram_bot_username": "autoslot_bot"}
    monkeypatch.setattr(get_settings(), "telegram_bot_username", None)
    assert (await client.get("/api/v1/public-config")).json() == {"telegram_bot_username": None}
