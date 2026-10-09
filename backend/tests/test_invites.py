"""Приглашения: выдача суперадмином, предпросмотр, регистрация, одноразовость."""

import asyncio
import datetime as dt

import pytest
from pydantic import SecretStr
from sqlalchemy import func, select

from app.core.config import get_settings
from app.core.security import hash_token
from app.models import Invite, User, UserRole
from tests.factories import PASSWORD, make_company, make_user, make_world, user_headers

SUPER_KEY = "k" * 40
AUTH = {"Authorization": f"Bearer {SUPER_KEY}"}
INVITES = "/api/v1/superadmin/invites"
PREVIEW = "/api/v1/invites/preview"
ACCEPT = "/api/v1/invites/accept"
ME = "/api/v1/admin/auth/me"
LOGIN = "/api/v1/admin/auth/login"


@pytest.fixture(autouse=True)
def superadmin_on(monkeypatch):
    monkeypatch.setattr(get_settings(), "superadmin_api_key", SecretStr(SUPER_KEY))


def token_of(url: str) -> str:
    assert "/invite/accept?token=" in url
    return url.split("token=")[1]


async def owner_invite(client, **body) -> dict:
    r = await client.post(INVITES, json=body, headers=AUTH)
    assert r.status_code == 201, r.text
    return r.json()


def reg(token: str, **over) -> dict:
    return {"token": token, "full_name": "Нурлан Сериков", "phone": "+7 702 333 44 55", "password": PASSWORD, **over}


# ───────────────────────────── выдача ─────────────────────────────


async def test_superadmin_issues_company_owner_invite(client, session):
    company = await make_company(session)
    created = await owner_invite(client, company_id=str(company.id))

    assert created["invite_url"].startswith(get_settings().admin_base_url.rstrip("/") + "/invite/accept?token=")
    exp = dt.datetime.fromisoformat(created["expires_at"])
    assert dt.timedelta(hours=47) < exp - dt.datetime.now(dt.timezone.utc) <= dt.timedelta(hours=48)
    row = await session.scalar(select(Invite))
    # В БД только SHA-256 токена
    assert row.token_hash == hash_token(token_of(created["invite_url"]))
    assert token_of(created["invite_url"]) not in row.token_hash
    assert row.role == UserRole.OWNER and row.company_id == company.id and row.organization_id is None


async def test_single_station_owner_invite_derives_company(client, session):
    company = await make_company(session)
    w = await make_world(session, company_id=company.id)
    await owner_invite(client, organization_id=str(w.org.id))
    row = await session.scalar(select(Invite))
    assert row.organization_id == w.org.id and row.company_id == company.id


@pytest.mark.parametrize("body", [{}, {"role": "MASTER", "company_id": "x"}, {"unknown": 1}])
async def test_invite_needs_a_scope(client, session, body):
    r = await client.post(INVITES, json=body, headers=AUTH)
    assert r.status_code == 422


async def test_invite_unknown_company_or_station(client, session):
    import uuid

    assert (await client.post(INVITES, json={"company_id": str(uuid.uuid4())}, headers=AUTH)).status_code == 404
    assert (await client.post(INVITES, json={"organization_id": str(uuid.uuid4())}, headers=AUTH)).status_code == 404


async def test_invite_rejects_station_from_another_company(client, session):
    a = await make_company(session, name="A", slug="net-a")
    b = await make_company(session, name="B", slug="net-b")
    w = await make_world(session, company_id=a.id)
    r = await client.post(INVITES, json={"company_id": str(b.id), "organization_id": str(w.org.id)}, headers=AUTH)
    assert r.status_code == 422


async def test_invite_for_registered_phone_is_rejected(client, session):
    w = await make_world(session)
    await make_user(session, org=w.org, phone="+77023334455")
    r = await client.post(INVITES, json={"organization_id": str(w.org.id), "phone": "+7 702 333 44 55"}, headers=AUTH)
    assert r.status_code == 409 and r.json()["code"] == "phone_already_registered"


async def test_invites_require_superadmin(client, session):
    company = await make_company(session)
    assert (await client.post(INVITES, json={"company_id": str(company.id)})).status_code == 401
    owner = await make_user(session, company=company)
    assert (await client.post(INVITES, json={"company_id": str(company.id)}, headers=user_headers(owner))).status_code in (
        401, 404,
    )


async def test_superadmin_revokes_invite(client, session):
    company = await make_company(session)
    created = await owner_invite(client, company_id=str(company.id))
    assert (await client.delete(f"{INVITES}/{created['id']}", headers=AUTH)).status_code == 204
    assert (await client.post(PREVIEW, json={"token": token_of(created["invite_url"])})).status_code == 404
    assert (await client.delete(f"{INVITES}/{created['id']}", headers=AUTH)).status_code == 404


# ───────────────────────────── предпросмотр ─────────────────────────────


async def test_preview_shows_target_without_consuming(client, session):
    company = await make_company(session, name="Denso Service")
    created = await owner_invite(client, company_id=str(company.id), phone="+7 702 333 44 55", full_name="Нурлан")
    token = token_of(created["invite_url"])

    for _ in range(2):  # предпросмотр не расходует ссылку
        r = await client.post(PREVIEW, json={"token": token})
        assert r.status_code == 200, r.text
        assert r.json() == {
            "company_name": "Denso Service",
            "organization_name": None,
            "role": "OWNER",
            "phone": "+77023334455",
            "full_name": "Нурлан",
            "title": None,
            "reset": False,
        }


async def test_preview_unknown_token_is_404(client):
    r = await client.post(PREVIEW, json={"token": "x" * 43})
    assert r.status_code == 404 and r.json()["code"] == "invalid_invite"


# ───────────────────────────── регистрация ─────────────────────────────


async def test_accept_creates_company_owner_and_logs_in(client, session):
    company = await make_company(session)
    w1 = await make_world(session, slug="denso-1", company_id=company.id)
    await make_world(session, slug="denso-2", company_id=company.id)
    created = await owner_invite(client, company_id=str(company.id))

    r = await client.post(ACCEPT, json=reg(token_of(created["invite_url"])))

    assert r.status_code == 201, r.text
    headers = {"Authorization": f"Bearer {r.json()['access_token']}"}
    me = (await client.get(ME, headers=headers)).json()
    assert me["role"] == "OWNER" and me["company"]["name"] == "Denso Service"
    assert {b["slug"] for b in me["branches"]} == {"denso-1", "denso-2"}
    user = await session.scalar(select(User))
    assert user.phone == "+77023334455" and user.organization_id is None and user.company_id == company.id
    assert user.password_hash != PASSWORD
    del w1
    # и обычный вход по паролю теперь работает
    assert (await client.post(LOGIN, json={"phone": "87023334455", "password": PASSWORD})).status_code == 200


async def test_accept_single_station_owner_is_bound_to_that_station(client, session):
    w = await make_world(session)
    created = await owner_invite(client, organization_id=str(w.org.id))
    r = await client.post(ACCEPT, json=reg(token_of(created["invite_url"])))
    assert r.status_code == 201
    user = await session.scalar(select(User))
    assert user.organization_id == w.org.id and user.company_id is None and user.role == UserRole.OWNER
    me = (await client.get(ME, headers={"Authorization": f"Bearer {r.json()['access_token']}"})).json()
    assert me["id"] == str(w.org.id) and me["company"] is None


async def test_invite_is_single_use(client, session):
    w = await make_world(session)
    token = token_of((await owner_invite(client, organization_id=str(w.org.id)))["invite_url"])
    assert (await client.post(ACCEPT, json=reg(token))).status_code == 201
    again = await client.post(ACCEPT, json=reg(token, phone="+7 702 999 88 77"))
    assert again.status_code == 404 and again.json()["code"] == "invalid_invite"
    assert (await client.post(PREVIEW, json={"token": token})).status_code == 404
    assert await session.scalar(select(func.count()).select_from(User)) == 1


async def test_parallel_accepts_create_exactly_one_user(client, session):
    w = await make_world(session)
    token = token_of((await owner_invite(client, organization_id=str(w.org.id)))["invite_url"])

    results = await asyncio.gather(
        client.post(ACCEPT, json=reg(token, phone="+7 702 111 00 01")),
        client.post(ACCEPT, json=reg(token, phone="+7 702 111 00 02")),
    )

    assert sorted(r.status_code for r in results) == [201, 404]
    assert await session.scalar(select(func.count()).select_from(User)) == 1


async def test_expired_invite_is_rejected(client, session):
    w = await make_world(session)
    token = token_of((await owner_invite(client, organization_id=str(w.org.id)))["invite_url"])
    row = await session.scalar(select(Invite))
    row.expires_at = dt.datetime.now(dt.timezone.utc) - dt.timedelta(seconds=1)
    await session.commit()

    assert (await client.post(ACCEPT, json=reg(token))).status_code == 404
    assert (await client.post(PREVIEW, json={"token": token})).status_code == 404
    assert await session.scalar(select(func.count()).select_from(User)) == 0


async def test_invite_of_inactive_station_is_rejected(client, session):
    w = await make_world(session)
    token = token_of((await owner_invite(client, organization_id=str(w.org.id)))["invite_url"])
    w.org.is_active = False
    await session.commit()
    assert (await client.post(ACCEPT, json=reg(token))).status_code == 404


async def test_phone_bound_invite_requires_that_number(client, session):
    w = await make_world(session)
    token = token_of((await owner_invite(client, organization_id=str(w.org.id), phone="+7 702 333 44 55"))["invite_url"])

    wrong = await client.post(ACCEPT, json=reg(token, phone="+7 702 999 99 99"))
    assert wrong.status_code == 422
    # номер можно не вводить: берётся из приглашения
    ok = await client.post(ACCEPT, json={"token": token, "full_name": "Нурлан", "password": PASSWORD})
    assert ok.status_code == 201
    assert (await session.scalar(select(User))).phone == "+77023334455"


async def test_name_comes_from_invite_when_not_typed(client, session):
    w = await make_world(session)
    token = token_of((await owner_invite(client, organization_id=str(w.org.id), full_name="Из приглашения"))["invite_url"])
    r = await client.post(ACCEPT, json={"token": token, "phone": "+7 702 333 44 55", "password": PASSWORD})
    assert r.status_code == 201
    assert (await session.scalar(select(User))).full_name == "Из приглашения"


@pytest.mark.parametrize(
    "over",
    [
        {"full_name": None},  # имени нет ни в форме, ни в приглашении
        {"full_name": "А"},
        {"phone": None},
        {"phone": "12345"},
        {"password": "short1"},
        {"password": "я" * 40},  # > 72 байт
    ],
)
async def test_accept_validation(client, session, over):
    w = await make_world(session)
    token = token_of((await owner_invite(client, organization_id=str(w.org.id)))["invite_url"])
    r = await client.post(ACCEPT, json=reg(token, **over))
    assert r.status_code == 422, r.text
    # неудачная попытка ссылку не сжигает
    assert (await client.post(PREVIEW, json={"token": token})).status_code == 200
    assert await session.scalar(select(func.count()).select_from(User)) == 0


async def test_phone_is_unique_system_wide(client, session):
    w = await make_world(session)
    await make_user(session, org=w.org, phone="+77023334455")
    token = token_of((await owner_invite(client, organization_id=str(w.org.id)))["invite_url"])
    r = await client.post(ACCEPT, json=reg(token))
    assert r.status_code == 409 and r.json()["code"] == "phone_already_registered"
    assert (await client.post(PREVIEW, json={"token": token})).status_code == 200  # ссылка осталась живой
