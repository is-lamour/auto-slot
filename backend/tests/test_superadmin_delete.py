"""Удаление СТО и сетей суперадмином + снятый лимит запросов (лимит остался только на неудачные попытки)."""

import uuid

import pytest
from pydantic import SecretStr
from sqlalchemy import func, select

from app.core.config import get_settings
from app.models import (
    AdminLoginToken,
    Booking,
    BookingStatus,
    Company,
    Invite,
    Organization,
    ScheduleRule,
    Service,
    User,
    UserRole,
    WorkBay,
)
from app.services import auth_service
from tests.factories import local_dt, make_booking, make_company, make_user, make_world, next_weekday, user_headers

SUPER_KEY = "k" * 40
AUTH = {"Authorization": f"Bearer {SUPER_KEY}"}
API = "/api/v1/superadmin"
ORGS = f"{API}/organizations"
COMPANIES = f"{API}/companies"


@pytest.fixture(autouse=True)
def superadmin_on(monkeypatch):
    monkeypatch.setattr(get_settings(), "superadmin_api_key", SecretStr(SUPER_KEY))


async def count(session, model, *where) -> int:
    return await session.scalar(select(func.count()).select_from(model).where(*where))


async def seed_org_with_everything(session, *, slug="to-delete", company: Company | None = None):
    """СТО с записями (прошлой, будущей активной и отменённой), мастером, приглашением и токеном входа."""
    w = await make_world(session, slug=slug, company_id=company.id if company else None)
    day = next_weekday(1)
    await make_booking(session, w, start=local_dt(day, "10:00"), status=BookingStatus.CONFIRMED)
    await make_booking(session, w, start=local_dt(day, "12:00"), status=BookingStatus.PENDING, bay=1)
    await make_booking(session, w, start=local_dt(day, "14:00"), status=BookingStatus.CANCELLED)
    master = await make_user(session, role=UserRole.MASTER, org=w.org)
    owner = await make_user(session, role=UserRole.OWNER, org=w.org)
    invite, _ = await auth_service.issue_invite(
        session, role=UserRole.MANAGER, company_id=w.org.company_id, organization_id=w.org.id, derive=True
    )
    reset, _ = await auth_service.issue_invite(
        session,
        role=UserRole.MASTER,
        company_id=w.org.company_id,
        organization_id=w.org.id,
        user_id=master.id,
        derive=True,
    )
    await auth_service.issue_user_token(session, master)
    await auth_service.issue_magic_token(session, w.org)
    await session.commit()
    return w, master, owner, invite, reset


# ───────────────────────────── удаление СТО ─────────────────────────────


async def test_delete_organization_removes_everything_it_owns(client, session):
    w, master, owner, *_ = await seed_org_with_everything(session)
    keep = await make_world(session, slug="keeper")
    await make_booking(session, keep, start=local_dt(next_weekday(2), "10:00"))
    stranger = await make_user(session, role=UserRole.MASTER, org=keep.org)
    org_id, master_id, keep_id, stranger_id = w.org.id, master.id, keep.org.id, stranger.id

    r = await client.delete(f"{ORGS}/{org_id}", headers=AUTH)
    assert r.status_code == 204 and r.content == b""

    assert await session.get(Organization, org_id, populate_existing=True) is None
    for model in (Booking, WorkBay, Service, ScheduleRule, AdminLoginToken, Invite):
        col = getattr(model, "organization_id")
        assert await count(session, model, col == org_id) == 0, model.__name__
    assert await count(session, User, User.organization_id == org_id) == 0
    assert await count(session, Invite, Invite.user_id == master_id) == 0
    assert await count(session, AdminLoginToken, AdminLoginToken.user_id == master_id) == 0
    # чужое СТО не тронуто
    assert await session.get(Organization, keep_id, populate_existing=True) is not None
    assert await count(session, Booking, Booking.organization_id == keep_id) == 1
    assert await session.get(User, stranger_id, populate_existing=True) is not None


async def test_delete_organization_frees_slug_chat_and_staff_phones(client, session):
    w, master, *_ = await seed_org_with_everything(session)
    chat_id, phone, slug = w.org.telegram_chat_id, master.phone, w.org.slug
    assert (await client.delete(f"{ORGS}/{w.org.id}", headers=AUTH)).status_code == 204

    new = await client.post(
        ORGS,
        json={"name": "Новое", "slug": slug, "phone": "+7 701 555 44 33", "address": "Алматы, Абая 1", "city": "Алматы"},
        headers=AUTH,
    )
    assert new.status_code == 201, new.text
    fresh = await make_world(session, slug="chat-reuse", chat_id=chat_id)  # чат снова свободен (UNIQUE)
    assert fresh.org.telegram_chat_id == chat_id
    await make_user(session, role=UserRole.MASTER, org=fresh.org, phone=phone)  # номер сотрудника свободен


async def test_deleted_organization_disappears_from_every_door(client, session):
    w, master, owner, *_ = await seed_org_with_everything(session)
    jwt_headers = user_headers(owner)
    link = await client.post(f"{ORGS}/{w.org.slug}/login-link", headers=AUTH)
    assert link.status_code == 200
    assert (await client.get(f"/api/v1/public/{w.org.slug}", params={})).status_code == 200
    assert (await client.get("/api/v1/admin/auth/me", headers=jwt_headers)).status_code == 200

    assert (await client.delete(f"{ORGS}/{w.org.id}", headers=AUTH)).status_code == 204

    assert (await client.get(f"/api/v1/public/{w.org.slug}")).status_code == 404
    assert (await client.get("/api/v1/admin/auth/me", headers=jwt_headers)).status_code == 401
    assert (await client.get(f"{ORGS}/{w.org.slug}/links", headers=AUTH)).status_code == 404
    assert w.org.slug not in [o["slug"] for o in (await client.get(ORGS, headers=AUTH)).json()]


async def test_delete_organization_inside_a_network_keeps_network_owner(client, session):
    company = await make_company(session)
    w, *_ = await seed_org_with_everything(session, company=company)
    other = await make_world(session, slug="denso-2", company_id=company.id)
    net_owner = await make_user(session, role=UserRole.OWNER, company=company)

    assert (await client.delete(f"{ORGS}/{w.org.id}", headers=AUTH)).status_code == 204

    assert await session.get(User, net_owner.id, populate_existing=True) is not None
    assert await session.get(Organization, other.org.id, populate_existing=True) is not None
    rows = (await client.get(COMPANIES, headers=AUTH)).json()
    assert [(c["slug"], c["branches_count"]) for c in rows] == [("denso", 1)]


async def test_delete_organization_unknown_and_bad_id(client, session):
    assert (await client.delete(f"{ORGS}/{uuid.uuid4()}", headers=AUTH)).status_code == 404
    assert (await client.delete(f"{ORGS}/not-a-uuid", headers=AUTH)).status_code == 422
    assert (await client.get(f"{ORGS}/{uuid.uuid4()}/deletion-impact", headers=AUTH)).status_code == 404


async def test_deleting_twice_is_404(client, session):
    w = await make_world(session)
    assert (await client.delete(f"{ORGS}/{w.org.id}", headers=AUTH)).status_code == 204
    assert (await client.delete(f"{ORGS}/{w.org.id}", headers=AUTH)).status_code == 404


async def test_delete_organization_with_upcoming_active_bookings_is_allowed(client, session):
    w, *_ = await seed_org_with_everything(session)
    impact = await client.get(f"{ORGS}/{w.org.id}/deletion-impact", headers=AUTH)
    assert impact.status_code == 200 and impact.json()["bookings_upcoming_active"] == 2
    assert (await client.delete(f"{ORGS}/{w.org.id}", headers=AUTH)).status_code == 204


async def test_deletion_impact_counts(client, session):
    w, *_ = await seed_org_with_everything(session)
    r = await client.get(f"{ORGS}/{w.org.id}/deletion-impact", headers=AUTH)
    assert r.status_code == 200
    # 3 записи (подтверждённая и ожидающая в будущем, отменённая), мастер и владелец, 2 живых приглашения
    assert r.json() == {"bookings_total": 3, "bookings_upcoming_active": 2, "staff": 2, "invites": 2}

    empty = await make_world(session, slug="empty-sto")
    assert (await client.get(f"{ORGS}/{empty.org.id}/deletion-impact", headers=AUTH)).json() == {
        "bookings_total": 0,
        "bookings_upcoming_active": 0,
        "staff": 0,
        "invites": 0,
    }


async def test_past_bookings_are_not_upcoming(client, session):
    w = await make_world(session)
    import datetime as dt

    past = local_dt(dt.date.today() - dt.timedelta(days=3), "10:00")
    await make_booking(session, w, start=past, status=BookingStatus.CONFIRMED)
    r = await client.get(f"{ORGS}/{w.org.id}/deletion-impact", headers=AUTH)
    assert r.json()["bookings_total"] == 1 and r.json()["bookings_upcoming_active"] == 0


async def test_org_delete_endpoints_require_superadmin(client, session):
    w = await make_world(session)
    url = f"{ORGS}/{w.org.id}"
    assert (await client.delete(url)).status_code == 401
    assert (await client.get(f"{url}/deletion-impact")).status_code == 401
    assert (await client.delete(url, headers={"Authorization": "Bearer nope"})).status_code == 401
    # мастер СТО — не суперадмин
    owner = await make_user(session, role=UserRole.OWNER, org=w.org)
    assert (await client.delete(url, headers=user_headers(owner))).status_code == 401
    assert await session.get(Organization, w.org.id, populate_existing=True) is not None


async def test_delete_endpoints_are_404_when_api_disabled(client, session, monkeypatch):
    monkeypatch.setattr(get_settings(), "superadmin_api_key", None)
    monkeypatch.setattr(get_settings(), "admin_base_url", "https://autoslot.kz")
    assert (await client.delete(f"{ORGS}/{uuid.uuid4()}")).status_code == 404
    assert (await client.delete(f"{COMPANIES}/{uuid.uuid4()}")).status_code == 404


# ───────────────────────────── удаление сети ─────────────────────────────


async def test_delete_company_with_branches_is_409(client, session):
    company = await make_company(session)
    w = await make_world(session, company_id=company.id)
    r = await client.delete(f"{COMPANIES}/{company.id}", headers=AUTH)
    assert r.status_code == 409
    assert r.json() == {"detail": "Сначала отвяжите или удалите филиалы этой сети", "code": "company_has_branches"}
    assert await session.get(Company, company.id, populate_existing=True) is not None
    assert (await session.get(Organization, w.org.id, populate_existing=True)).company_id == company.id


async def test_delete_company_after_detaching_branch(client, session):
    company = await make_company(session)
    w = await make_world(session, company_id=company.id)
    assert (await client.patch(f"{ORGS}/{w.org.id}", json={"company_id": None}, headers=AUTH)).status_code == 200
    company_id, org_id = company.id, w.org.id
    assert (await client.delete(f"{COMPANIES}/{company_id}", headers=AUTH)).status_code == 204
    assert await session.get(Company, company_id, populate_existing=True) is None
    assert await session.get(Organization, org_id, populate_existing=True) is not None  # одиночное СТО живёт


async def test_delete_company_after_deleting_its_last_branch(client, session):
    company = await make_company(session)
    w = await make_world(session, company_id=company.id)
    assert (await client.delete(f"{COMPANIES}/{company.id}", headers=AUTH)).status_code == 409
    assert (await client.delete(f"{ORGS}/{w.org.id}", headers=AUTH)).status_code == 204
    assert (await client.delete(f"{COMPANIES}/{company.id}", headers=AUTH)).status_code == 204


async def test_delete_company_removes_owner_and_invites_and_frees_slug_and_phone(client, session):
    company = await make_company(session)
    owner = await make_user(session, role=UserRole.OWNER, company=company)
    phone, company_id, owner_id = owner.phone, company.id, owner.id
    live, _ = await auth_service.issue_invite(
        session, role=UserRole.OWNER, company_id=company.id, organization_id=None, derive=True
    )
    reset, _ = await auth_service.issue_invite(
        session, role=UserRole.OWNER, company_id=company.id, organization_id=None, user_id=owner.id, derive=True
    )
    await auth_service.issue_user_token(session, owner)
    await session.commit()
    other = await make_company(session, name="Другая", slug="other")
    other_owner = await make_user(session, role=UserRole.OWNER, company=other)
    other_id, other_owner_id = other.id, other_owner.id

    assert (await client.delete(f"{COMPANIES}/{company_id}", headers=AUTH)).status_code == 204

    assert await session.get(Company, company_id, populate_existing=True) is None
    assert await session.get(User, owner_id, populate_existing=True) is None
    assert await count(session, Invite, Invite.company_id == company_id) == 0
    assert await count(session, AdminLoginToken, AdminLoginToken.user_id == owner_id) == 0
    assert await session.get(Company, other_id, populate_existing=True) is not None and await session.get(User, other_owner_id, populate_existing=True) is not None
    # slug витрины и телефон владельца свободны
    assert (await client.post(COMPANIES, json={"name": "Новая", "slug": "denso"}, headers=AUTH)).status_code == 201
    await make_user(session, role=UserRole.OWNER, company=other, phone=phone)
    assert [c["slug"] for c in (await client.get(COMPANIES, headers=AUTH)).json()].count("denso") == 1


async def test_deleted_company_owner_loses_access_at_once(client, session):
    company = await make_company(session)
    owner = await make_user(session, role=UserRole.OWNER, company=company)
    headers = user_headers(owner)
    assert (await client.delete(f"{COMPANIES}/{company.id}", headers=AUTH)).status_code == 204
    assert (await client.get("/api/v1/admin/auth/me", headers=headers)).status_code == 401
    assert (await client.get(f"/api/v1/public-companies/{company.slug}")).status_code == 404


async def test_delete_company_unknown_bad_id_and_auth(client, session):
    assert (await client.delete(f"{COMPANIES}/{uuid.uuid4()}", headers=AUTH)).status_code == 404
    assert (await client.delete(f"{COMPANIES}/nope", headers=AUTH)).status_code == 422
    company = await make_company(session)
    assert (await client.delete(f"{COMPANIES}/{company.id}")).status_code == 401
    assert (await client.delete(f"{COMPANIES}/{company.id}", headers={"Authorization": "Bearer x"})).status_code == 401
    assert await session.get(Company, company.id, populate_existing=True) is not None


async def test_company_list_drops_deleted_company(client, session):
    company = await make_company(session)
    assert len((await client.get(COMPANIES, headers=AUTH)).json()) == 1
    await client.delete(f"{COMPANIES}/{company.id}", headers=AUTH)
    assert (await client.get(COMPANIES, headers=AUTH)).json() == []


# ───────────────────────────── лимиты ─────────────────────────────


@pytest.fixture
def limits_on(monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_enabled", True)


async def test_authorized_superadmin_is_never_rate_limited(client, session, limits_on):
    await make_world(session)
    codes = {(await client.get(ORGS, headers=AUTH)).status_code for _ in range(120)}
    assert codes == {200}
    assert {(await client.get(f"{COMPANIES}", headers=AUTH)).status_code for _ in range(60)} == {200}
    assert {(await client.get(f"{API}/auth/session", headers=AUTH)).status_code for _ in range(60)} == {204}


async def test_cookie_session_is_never_rate_limited(client, session, limits_on):
    assert (await client.post(f"{API}/auth/login", json={"key": SUPER_KEY})).status_code == 204
    codes = {(await client.get(ORGS)).status_code for _ in range(100)}
    assert codes == {200}


async def test_failed_attempts_are_limited_to_20_per_minute(client, limits_on):
    codes = [(await client.get(ORGS, headers={"Authorization": "Bearer nope"})).status_code for _ in range(22)]
    assert codes == [401] * 20 + [429] * 2
    blocked = await client.get(ORGS, headers={"Authorization": "Bearer nope"})
    assert blocked.status_code == 429 and int(blocked.headers["retry-after"]) >= 1
    assert blocked.json()["code"] == "rate_limited"


async def test_exhausted_failure_limit_blocks_even_the_right_key(client, limits_on):
    for _ in range(20):
        await client.get(ORGS, headers={"Authorization": "Bearer nope"})
    # иначе подбор остановить нельзя: верная догадка прошла бы сквозь лимит
    assert (await client.get(ORGS, headers=AUTH)).status_code == 429


async def test_missing_and_foreign_cookie_count_as_failures(client, limits_on):
    codes = [(await client.get(f"{API}/auth/session")).status_code for _ in range(21)]
    assert codes == [401] * 20 + [429]


async def test_success_does_not_consume_the_failure_budget(client, session, limits_on):
    await make_world(session)
    for _ in range(19):
        assert (await client.get(ORGS, headers={"Authorization": "Bearer nope"})).status_code == 401
    for _ in range(50):
        assert (await client.get(ORGS, headers=AUTH)).status_code == 200
    assert (await client.get(ORGS, headers={"Authorization": "Bearer nope"})).status_code == 401  # 20-я неудача


async def test_failure_limit_is_per_ip(client, limits_on, monkeypatch):
    monkeypatch.setattr(get_settings(), "trust_proxy", True)
    for _ in range(20):
        await client.get(ORGS, headers={"Authorization": "Bearer nope", "x-forwarded-for": "1.1.1.1"})
    assert (await client.get(ORGS, headers={"Authorization": "Bearer nope", "x-forwarded-for": "1.1.1.1"})).status_code == 429
    assert (await client.get(ORGS, headers={**AUTH, "x-forwarded-for": "2.2.2.2"})).status_code == 200


async def test_login_keeps_its_own_5_per_minute(client, limits_on):
    codes = [(await client.post(f"{API}/auth/login", json={"key": "nope"})).status_code for _ in range(6)]
    assert codes == [401] * 5 + [429]


async def test_disabled_api_is_404_not_429(client, limits_on, monkeypatch):
    monkeypatch.setattr(get_settings(), "superadmin_api_key", None)
    monkeypatch.setattr(get_settings(), "admin_base_url", "https://autoslot.kz")
    codes = {(await client.get(ORGS, headers={"Authorization": "Bearer nope"})).status_code for _ in range(30)}
    assert codes == {404}


async def test_deleting_works_without_hitting_limits(client, session, limits_on):
    orgs = [await make_world(session, slug=f"sto-{i}") for i in range(30)]
    for w in orgs:
        assert (await client.delete(f"{ORGS}/{w.org.id}", headers=AUTH)).status_code == 204
