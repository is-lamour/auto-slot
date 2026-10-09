"""Сети СТО: суперадмин (CRUD, привязка филиалов), общее пространство slug и витрина /b/<company-slug>."""

import uuid

import pytest
from pydantic import SecretStr
from sqlalchemy import select

from app.core.config import get_settings
from app.core.slug import RESERVED_SLUGS
from app.models import Company, Organization, UserRole
from tests.factories import make_company, make_user, make_world, user_headers

SUPER_KEY = "k" * 40
AUTH = {"Authorization": f"Bearer {SUPER_KEY}"}
API = "/api/v1/superadmin"
COMPANIES = f"{API}/companies"
ORGS = f"{API}/organizations"
PUBLIC_COMPANY = "/api/v1/public-companies"

NEW_ORG = {
    "name": "Филиал Север",
    "slug": "denso-north",
    "phone": "+7 701 555 44 33",
    "address": "Алматы, ул. Абая, 1",
    "city": "Алматы",
}


@pytest.fixture(autouse=True)
def superadmin_on(monkeypatch):
    monkeypatch.setattr(get_settings(), "superadmin_api_key", SecretStr(SUPER_KEY))
    monkeypatch.setattr(get_settings(), "telegram_bot_username", "autoslot_bot")


# ───────────────────────────── CRUD сетей ─────────────────────────────


async def test_create_and_list_company(client, session):
    r = await client.post(COMPANIES, json={"name": "  Denso   Service ", "slug": " DENSO "}, headers=AUTH)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["name"] == "Denso Service" and body["slug"] == "denso" and body["branches_count"] == 0
    assert body["booking_url"].endswith("/b/denso")

    await make_world(session, slug="denso-1", company_id=uuid.UUID(body["id"]))
    rows = (await client.get(COMPANIES, headers=AUTH)).json()
    assert [(c["slug"], c["branches_count"]) for c in rows] == [("denso", 1)]


async def test_company_slug_is_optional(client, session):
    r = await client.post(COMPANIES, json={"name": "Без витрины"}, headers=AUTH)
    assert r.status_code == 201 and r.json()["slug"] is None and r.json()["booking_url"] is None
    # два раза без slug — не конфликт (UNIQUE не срабатывает на NULL)
    assert (await client.post(COMPANIES, json={"name": "Тоже без витрины"}, headers=AUTH)).status_code == 201
    assert (await client.post(COMPANIES, json={"name": "Пустой", "slug": ""}, headers=AUTH)).status_code == 201


async def test_company_endpoints_require_superadmin(client, session):
    company = await make_company(session)
    owner = await make_user(session, company=company)
    assert (await client.get(COMPANIES)).status_code == 401
    assert (await client.get(COMPANIES, headers=user_headers(owner))).status_code in (401, 404)
    assert (await client.post(COMPANIES, json={"name": "Хак"}, headers=user_headers(owner))).status_code in (401, 404)


@pytest.mark.parametrize("slug", ["ab", "a" * 41, "Bad_Slug", "-x-y", "x--y", "my slug"])
async def test_company_slug_format(client, slug):
    r = await client.post(COMPANIES, json={"name": "Сеть", "slug": slug.lower() if slug != "Bad_Slug" else slug}, headers=AUTH)
    assert r.status_code == 422, r.text


@pytest.mark.parametrize("slug", sorted(s for s in RESERVED_SLUGS if len(s) >= 3))
async def test_company_reserved_slugs(client, slug):
    r = await client.post(COMPANIES, json={"name": "Сеть", "slug": slug}, headers=AUTH)
    assert r.status_code == 422 and r.json()["code"] == "reserved_slug"


async def test_company_slug_cannot_take_station_slug(client, session):
    await make_world(session, slug="nomad-auto")
    r = await client.post(COMPANIES, json={"name": "Сеть", "slug": "nomad-auto"}, headers=AUTH)
    assert r.status_code == 409 and r.json()["code"] == "slug_already_exists"


async def test_station_slug_cannot_take_company_slug(client, session):
    await make_company(session, slug="denso")
    created = await client.post(ORGS, json={**NEW_ORG, "slug": "denso"}, headers=AUTH)
    assert created.status_code == 409

    w = await make_world(session, slug="other-sto")
    patched = await client.patch(f"{ORGS}/{w.org.id}", json={"slug": "denso"}, headers=AUTH)
    assert patched.status_code == 409 and patched.json()["code"] == "slug_already_exists"
    await session.refresh(w.org)
    assert w.org.slug == "other-sto"


async def test_company_slug_unique_between_companies_and_patch(client, session):
    a = await make_company(session, name="A", slug="net-a")
    b = await make_company(session, name="B", slug="net-b")
    clash = await client.patch(f"{COMPANIES}/{b.id}", json={"slug": "net-a"}, headers=AUTH)
    assert clash.status_code == 409 and clash.json()["code"] == "slug_already_exists"
    same = await client.patch(f"{COMPANIES}/{a.id}", json={"slug": "net-a", "name": "A2"}, headers=AUTH)
    assert same.status_code == 200 and same.json()["name"] == "A2"
    moved = await client.patch(f"{COMPANIES}/{a.id}", json={"slug": "net-a2"}, headers=AUTH)
    assert moved.status_code == 200 and moved.json()["slug"] == "net-a2"
    cleared = await client.patch(f"{COMPANIES}/{a.id}", json={"slug": None}, headers=AUTH)
    assert cleared.status_code == 200 and cleared.json()["slug"] is None


async def test_company_patch_validation(client, session):
    a = await make_company(session)
    assert (await client.patch(f"{COMPANIES}/{a.id}", json={}, headers=AUTH)).status_code == 422
    assert (await client.patch(f"{COMPANIES}/{a.id}", json={"name": None}, headers=AUTH)).status_code == 422
    assert (await client.patch(f"{COMPANIES}/{a.id}", json={"slug": "Bad"}, headers=AUTH)).status_code == 422
    assert (await client.patch(f"{COMPANIES}/{uuid.uuid4()}", json={"name": "Х" * 3}, headers=AUTH)).status_code == 404


async def test_company_detail_lists_branches_users_and_invites(client, session):
    company = await make_company(session)
    w = await make_world(session, slug="denso-1", company_id=company.id)
    owner = await make_user(session, company=company, full_name="Владелец сети")
    staff = await make_user(session, org=w.org, role=UserRole.MASTER, full_name="Мастер")
    await client.post(f"{API}/invites", json={"company_id": str(company.id)}, headers=AUTH)

    r = await client.get(f"{COMPANIES}/{company.id}", headers=AUTH)

    assert r.status_code == 200, r.text
    body = r.json()
    assert [b["slug"] for b in body["branches"]] == ["denso-1"] and body["branches"][0]["company_name"] == "Denso Service"
    assert {u["id"] for u in body["users"]} == {str(owner.id), str(staff.id)}
    assert len(body["invites"]) == 1 and body["invites"][0]["role"] == "OWNER"
    assert "password" not in r.text and "token" not in str(body["invites"])


# ───────────────────────────── филиалы в сети ─────────────────────────────


async def test_create_station_inside_company(client, session):
    company = await make_company(session)
    r = await client.post(ORGS, json={**NEW_ORG, "company_id": str(company.id)}, headers=AUTH)
    assert r.status_code == 201, r.text
    org = await session.scalar(select(Organization).where(Organization.slug == "denso-north"))
    assert org.company_id == company.id
    listed = {o["slug"]: o for o in (await client.get(ORGS, headers=AUTH)).json()}
    assert listed["denso-north"]["company_id"] == str(company.id) and listed["denso-north"]["company_name"] == "Denso Service"


async def test_create_station_in_unknown_company_is_404(client):
    r = await client.post(ORGS, json={**NEW_ORG, "company_id": str(uuid.uuid4())}, headers=AUTH)
    assert r.status_code == 404


async def test_attach_and_detach_existing_station(client, session):
    company = await make_company(session)
    w = await make_world(session)
    staff = await make_user(session, org=w.org, role=UserRole.MANAGER)
    net_owner = await make_user(session, company=company)

    attached = await client.patch(f"{ORGS}/{w.org.id}", json={"company_id": str(company.id)}, headers=AUTH)
    assert attached.status_code == 200 and attached.json()["company_name"] == "Denso Service"
    await session.refresh(staff)
    assert staff.company_id == company.id  # сотрудники СТО следуют за ним

    detached = await client.patch(f"{ORGS}/{w.org.id}", json={"company_id": None}, headers=AUTH)
    assert detached.status_code == 200 and detached.json()["company_id"] is None
    await session.refresh(staff)
    await session.refresh(net_owner)
    assert staff.company_id is None
    assert net_owner.company_id == company.id and net_owner.organization_id is None  # владелец сети не тронут


async def test_attach_to_unknown_company_is_404(client, session):
    w = await make_world(session)
    r = await client.patch(f"{ORGS}/{w.org.id}", json={"company_id": str(uuid.uuid4())}, headers=AUTH)
    assert r.status_code == 404


async def test_standalone_station_is_unaffected(client, session):
    w = await make_world(session)
    r = await client.get(f"/api/v1/public/{w.org.slug}")
    assert r.status_code == 200
    org = await session.scalar(select(Organization))
    assert org.company_id is None
    assert (await client.get(f"{PUBLIC_COMPANY}/{w.org.slug}")).status_code == 404  # slug СТО — не сеть


async def test_user_token_cannot_reach_superadmin_user_endpoints(client, session):
    company = await make_company(session)
    owner = await make_user(session, company=company)
    r = await client.patch(f"{API}/users/{owner.id}", json={"is_active": False}, headers=user_headers(owner))
    assert r.status_code in (401, 404)


async def test_superadmin_can_disable_owner(client, session):
    company = await make_company(session)
    await make_world(session, company_id=company.id)
    owner = await make_user(session, company=company)
    headers = user_headers(owner)
    assert (await client.get("/api/v1/admin/auth/me", headers=headers)).status_code == 200

    r = await client.patch(f"{API}/users/{owner.id}", json={"is_active": False}, headers=AUTH)

    assert r.status_code == 200 and r.json()["is_active"] is False
    assert (await client.get("/api/v1/admin/auth/me", headers=headers)).status_code == 401
    assert (await client.patch(f"{API}/users/{uuid.uuid4()}", json={"is_active": True}, headers=AUTH)).status_code == 404


# ───────────────────────────── витрина сети ─────────────────────────────


async def test_public_company_lists_active_branches_without_secrets(client, session):
    company = await make_company(session, name="Denso Service", slug="denso")
    a = await make_world(session, slug="denso-a", company_id=company.id)
    a.org.address = "Алматы, Абая 1"
    await session.commit()
    await make_world(session, slug="denso-b", company_id=company.id, chat_id=None)
    off = await make_world(session, slug="denso-off", company_id=company.id, is_active=False)
    await make_world(session, slug="solo")  # не входит в сеть
    del off

    r = await client.get(f"{PUBLIC_COMPANY}/denso")

    assert r.status_code == 200, r.text
    body = r.json()
    assert body["name"] == "Denso Service" and body["slug"] == "denso"
    assert [b["slug"] for b in body["branches"]] == ["denso-a", "denso-b"]
    first = body["branches"][0]
    assert first == {
        "name": a.org.name, "slug": "denso-a", "address": "Алматы, Абая 1", "city": "Алматы",
        "phone": a.org.phone, "online_booking": True,
    }
    assert body["branches"][1]["online_booking"] is False
    for secret in ("telegram", "bind", "logo", "banner"):
        assert secret not in r.text.lower()


async def test_public_company_unknown_or_empty_is_404(client, session):
    assert (await client.get(f"{PUBLIC_COMPANY}/nope")).status_code == 404
    company = await make_company(session, slug="empty-net")
    assert (await client.get(f"{PUBLIC_COMPANY}/empty-net")).status_code == 404  # нет филиалов
    await make_world(session, slug="x-off", company_id=company.id, is_active=False)
    assert (await client.get(f"{PUBLIC_COMPANY}/empty-net")).status_code == 404  # только отключённые


async def test_company_without_slug_has_no_storefront_but_branches_work(client, session):
    company = await make_company(session, slug=None)
    w = await make_world(session, slug="direct-branch", company_id=company.id)
    assert (await client.get(f"/api/v1/public/{w.org.slug}")).status_code == 200


async def test_branch_links_work_directly(client, session):
    company = await make_company(session)
    w = await make_world(session, slug="denso-a", company_id=company.id)
    r = await client.get("/api/v1/public/denso-a")
    assert r.status_code == 200 and r.json()["slug"] == "denso-a" and w.org.company_id == company.id
    # slug сети не открывается как СТО
    assert (await client.get("/api/v1/public/denso")).status_code == 404
