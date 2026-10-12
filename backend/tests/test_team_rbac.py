"""Команда, матрица прав ролей и изоляция филиалов сети."""

import uuid

import pytest
from sqlalchemy import func, select

from app.models import Invite, User, UserRole
from tests.factories import (
    local_dt,
    make_booking,
    make_company,
    make_user,
    make_world,
    next_weekday,
    user_headers,
)
from tests.test_admin_auth import auth_headers

TEAM = "/api/v1/admin/team"
ME = "/api/v1/admin/auth/me"
BOOKINGS = "/api/v1/admin/bookings"
ACCEPT = "/api/v1/invites/accept"
TUESDAY = next_weekday(1)
DAY = {"from_date": TUESDAY.isoformat(), "to_date": TUESDAY.isoformat()}


class Net:
    """Сеть из двух филиалов + владелец сети, менеджеры, мастер и чужая сеть."""


@pytest.fixture
async def net(session):
    n = Net()
    n.company = await make_company(session, name="Denso Service", slug="denso")
    n.a = await make_world(session, slug="denso-a", company_id=n.company.id)
    n.b = await make_world(session, slug="denso-b", company_id=n.company.id)
    n.owner = await make_user(session, company=n.company, role=UserRole.OWNER)
    n.mgr_a = await make_user(session, org=n.a.org, role=UserRole.MANAGER)
    n.master_a = await make_user(session, org=n.a.org, role=UserRole.MASTER)
    n.mgr_b = await make_user(session, org=n.b.org, role=UserRole.MANAGER)
    n.other_company = await make_company(session, name="Чужая сеть", slug="chuzhaya")
    n.x = await make_world(session, slug="chuzhaya-x", company_id=n.other_company.id)
    n.x_owner = await make_user(session, company=n.other_company, role=UserRole.OWNER)
    return n


# ───────────────────────────── матрица прав ─────────────────────────────

SERVICE = {"name": "Диагностика", "price": 5000, "duration_minutes": 30}
BAY = {"name": "Пост 9"}

# (метод, путь, тело) → какие роли пускаем. Записи — все; чтение постов/услуг — все (сетка и Quick Booking);
# изменения услуг/постов и график — OWNER+MANAGER; профиль и команда — только OWNER
ALL = {"OWNER", "MANAGER", "MASTER"}
STAFF = {"OWNER", "MANAGER"}
OWNER_ONLY = {"OWNER"}
MATRIX = [
    ("GET", BOOKINGS, None, ALL),
    ("GET", "/api/v1/admin/work-bays", None, ALL),
    ("GET", "/api/v1/admin/services", None, ALL),
    ("POST", "/api/v1/admin/services", SERVICE, STAFF),
    ("POST", "/api/v1/admin/work-bays", BAY, STAFF),
    ("GET", "/api/v1/admin/schedule", None, STAFF),
    ("GET", "/api/v1/admin/organization", None, OWNER_ONLY),
    ("PATCH", "/api/v1/admin/organization", {"name": "Новое имя СТО"}, OWNER_ONLY),
    ("GET", TEAM, None, OWNER_ONLY),
]


@pytest.mark.parametrize("role", ["OWNER", "MANAGER", "MASTER"])
@pytest.mark.parametrize("method,path,body,allowed", MATRIX, ids=[f"{m} {p.split('/api/v1')[1]}" for m, p, _, _ in MATRIX])
async def test_role_matrix(client, session, role, method, path, body, allowed):
    w = await make_world(session)
    user = await make_user(session, org=w.org, role=UserRole(role))
    kwargs = {"params": DAY} if path == BOOKINGS else {}
    r = await client.request(method, path, json=body, headers=user_headers(user), **kwargs)
    if role in allowed:
        assert r.status_code in (200, 201), (role, r.status_code, r.text)
    else:
        # настройки СТО — только владелец (role_forbidden), остальное зависит от выданных прав (permission_denied)
        assert r.status_code == 403 and r.json()["code"] in ("role_forbidden", "permission_denied"), (
            role, r.status_code, r.text,
        )


async def test_master_can_work_with_bookings(client, session):
    w = await make_world(session)
    master = await make_user(session, org=w.org, role=UserRole.MASTER)
    headers = user_headers(master)
    booking = await make_booking(session, w, start=local_dt(TUESDAY, "10:00"))

    quick = await client.post(
        "/api/v1/admin/bookings/quick",
        json={"service_id": str(w.s30.id), "date": TUESDAY.isoformat(), "time": "12:00"},
        headers=headers,
    )
    assert quick.status_code == 201, quick.text
    done = await client.patch(
        f"{BOOKINGS}/{booking.id}/status", json={"status": "confirmed"}, headers=headers
    )
    assert done.status_code == 200


async def test_master_cannot_modify_services_or_bays_even_by_id(client, session):
    w = await make_world(session)
    master = await make_user(session, org=w.org, role=UserRole.MASTER)
    headers = user_headers(master)
    assert (await client.patch(f"/api/v1/admin/services/{w.s30.id}", json={"price": 1}, headers=headers)).status_code == 403
    assert (await client.patch(f"/api/v1/admin/work-bays/{w.bays[0].id}", json={"name": "x"}, headers=headers)).status_code == 403
    assert (await client.put("/api/v1/admin/schedule", json={"days": []}, headers=headers)).status_code == 403


async def test_telegram_session_keeps_full_owner_rights(client, session):
    """Вход через бота = владелец своего СТО (обратная совместимость одиночных СТО)."""
    w = await make_world(session)
    headers = await auth_headers(client, session, w)
    for path in ("/api/v1/admin/organization", "/api/v1/admin/schedule", "/api/v1/admin/services", TEAM):
        assert (await client.get(path, headers=headers)).status_code == 200, path


# ───────────────────────────── изоляция филиалов ─────────────────────────────


async def test_owner_switches_branches_with_header(client, session, net):
    default = (await client.get(ME, headers=user_headers(net.owner))).json()
    assert default["id"] == str(net.a.org.id)  # без заголовка — первый филиал
    assert {b["slug"] for b in default["branches"]} == {"denso-a", "denso-b"}
    assert default["company"]["name"] == "Denso Service"

    to_b = (await client.get(ME, headers=user_headers(net.owner, net.b.org))).json()
    assert to_b["id"] == str(net.b.org.id)


async def test_branch_context_scopes_the_schedule(client, session, net):
    ba = await make_booking(session, net.a, start=local_dt(TUESDAY, "10:00"), client_name="Клиент A")
    bb = await make_booking(session, net.b, start=local_dt(TUESDAY, "11:00"), client_name="Клиент B")

    in_a = (await client.get(BOOKINGS, params=DAY, headers=user_headers(net.owner, net.a.org))).json()
    in_b = (await client.get(BOOKINGS, params=DAY, headers=user_headers(net.owner, net.b.org))).json()

    assert [x["id"] for x in in_a] == [str(ba.id)]
    assert [x["id"] for x in in_b] == [str(bb.id)]
    # запись другого филиала по id в чужом контексте не находится
    hit = await client.patch(
        f"{BOOKINGS}/{bb.id}/status", json={"status": "cancelled"}, headers=user_headers(net.owner, net.a.org)
    )
    assert hit.status_code == 404


@pytest.mark.parametrize("target", ["x_station", "random", "garbage"])
async def test_owner_cannot_pick_foreign_or_unknown_branch(client, session, net, target):
    header = {
        "x_station": str(net.x.org.id),  # СТО чужой сети
        "random": str(uuid.uuid4()),
        "garbage": "not-a-uuid",
    }[target]
    headers = {**user_headers(net.owner), "X-Organization-Id": header}
    for path in (ME, BOOKINGS):
        r = await client.get(path, headers=headers, params=DAY if path == BOOKINGS else None)
        assert r.status_code == 403 and r.json()["code"] == "forbidden_branch"


async def test_branch_staff_is_pinned_to_own_station(client, session, net):
    """Менеджеру филиала A заголовок ничего не даёт: переключаться некуда, видит только свой."""
    bb = await make_booking(session, net.b, start=local_dt(TUESDAY, "11:00"))
    headers = user_headers(net.mgr_a, net.b.org)

    me = (await client.get(ME, headers=headers)).json()
    rows = (await client.get(BOOKINGS, params=DAY, headers=headers)).json()

    assert me["id"] == str(net.a.org.id) and [b["id"] for b in me["branches"]] == [str(net.a.org.id)]
    assert rows == [] and str(bb.id) not in str(rows)
    assert (await client.patch(f"{BOOKINGS}/{bb.id}/status", json={"status": "cancelled"}, headers=headers)).status_code == 404


async def test_other_network_owner_does_not_see_this_network(client, session, net):
    me = (await client.get(ME, headers=user_headers(net.x_owner))).json()
    assert {b["slug"] for b in me["branches"]} == {"chuzhaya-x"}
    denied = await client.get(ME, headers=user_headers(net.x_owner, net.a.org))
    assert denied.status_code == 403


async def test_inactive_branch_is_not_selectable(client, session, net):
    net.b.org.is_active = False
    await session.commit()
    me = (await client.get(ME, headers=user_headers(net.owner))).json()
    assert [b["slug"] for b in me["branches"]] == ["denso-a"]
    assert (await client.get(ME, headers=user_headers(net.owner, net.b.org))).status_code == 403


async def test_branch_attached_later_appears_without_new_token(client, session, net):
    extra = await make_world(session, slug="denso-c")
    headers = user_headers(net.owner)
    assert len((await client.get(ME, headers=headers)).json()["branches"]) == 2
    extra.org.company_id = net.company.id
    await session.commit()
    assert len((await client.get(ME, headers=headers)).json()["branches"]) == 3


# ───────────────────────────── команда ─────────────────────────────


async def test_company_owner_sees_whole_company_team(client, session, net):
    r = await client.get(TEAM, headers=user_headers(net.owner))
    assert r.status_code == 200
    body = r.json()
    assert {u["id"] for u in body["users"]} == {
        str(net.owner.id), str(net.mgr_a.id), str(net.master_a.id), str(net.mgr_b.id)
    }
    assert str(net.x_owner.id) not in r.text and "password" not in r.text
    owner_row = next(u for u in body["users"] if u["id"] == str(net.owner.id))
    assert owner_row["organization_id"] is None and owner_row["organization_name"] is None


async def test_station_owner_sees_only_own_station_team(client, session, net):
    station_owner = await make_user(session, org=net.a.org, role=UserRole.OWNER)
    r = await client.get(TEAM, headers=user_headers(station_owner))
    ids = {u["id"] for u in r.json()["users"]}
    assert ids == {str(station_owner.id), str(net.mgr_a.id), str(net.master_a.id)}


async def test_owner_invites_staff_who_registers_and_gets_scoped_access(client, session, net):
    r = await client.post(
        TEAM + "/invites",
        json={"role": "MASTER", "organization_id": str(net.b.org.id), "phone": "+7 702 555 66 77"},
        headers=user_headers(net.owner),
    )
    assert r.status_code == 201, r.text
    url = r.json()["invite_url"]
    assert "/invite/accept?token=" in url

    listing = (await client.get(TEAM, headers=user_headers(net.owner))).json()
    assert [(i["role"], i["organization_name"], i["phone"]) for i in listing["invites"]] == [
        ("MASTER", net.b.org.name, "+77025556677")
    ]
    assert "token" not in str(listing["invites"])

    reg = await client.post(
        ACCEPT, json={"token": url.split("token=")[1], "full_name": "Мастер Б", "password": "password-123"}
    )
    assert reg.status_code == 201, reg.text
    master = await session.scalar(select(User).where(User.phone == "+77025556677"))
    assert master.role == UserRole.MASTER and master.organization_id == net.b.org.id
    assert master.company_id == net.company.id
    me = (await client.get(ME, headers={"Authorization": f"Bearer {reg.json()['access_token']}"})).json()
    assert me["id"] == str(net.b.org.id) and me["role"] == "MASTER"
    # приглашение из списка исчезло
    assert (await client.get(TEAM, headers=user_headers(net.owner))).json()["invites"] == []


async def test_owner_cannot_invite_owner(client, session, net):
    r = await client.post(
        TEAM + "/invites", json={"role": "OWNER", "organization_id": str(net.a.org.id)}, headers=user_headers(net.owner)
    )
    assert r.status_code == 422


async def test_owner_cannot_invite_into_foreign_station(client, session, net):
    r = await client.post(
        TEAM + "/invites", json={"role": "MANAGER", "organization_id": str(net.x.org.id)}, headers=user_headers(net.owner)
    )
    assert r.status_code == 404
    assert await session.scalar(select(func.count()).select_from(Invite)) == 0


async def test_station_owner_cannot_invite_into_sibling_branch(client, session, net):
    station_owner = await make_user(session, org=net.a.org, role=UserRole.OWNER)
    r = await client.post(
        TEAM + "/invites", json={"role": "MANAGER", "organization_id": str(net.b.org.id)}, headers=user_headers(station_owner)
    )
    assert r.status_code == 404


async def test_telegram_owner_can_invite_into_own_station_only(client, session, net):
    headers = await auth_headers(client, session, net.a)
    ok = await client.post(TEAM + "/invites", json={"role": "MASTER", "organization_id": str(net.a.org.id)}, headers=headers)
    assert ok.status_code == 201
    other = await client.post(
        TEAM + "/invites", json={"role": "MASTER", "organization_id": str(net.b.org.id)}, headers=headers
    )
    assert other.status_code == 404


async def test_revoke_invite_scoped_to_owner_zone(client, session, net):
    created = (
        await client.post(
            TEAM + "/invites", json={"role": "MANAGER", "organization_id": str(net.a.org.id)}, headers=user_headers(net.owner)
        )
    ).json()
    foreign = await client.delete(f"{TEAM}/invites/{created['id']}", headers=user_headers(net.x_owner))
    assert foreign.status_code == 404
    ok = await client.delete(f"{TEAM}/invites/{created['id']}", headers=user_headers(net.owner))
    assert ok.status_code == 204
    token = None  # ссылка больше не работает
    del token
    assert await session.scalar(select(func.count()).select_from(Invite)) == 0


async def test_dismissal_revokes_session_instantly_and_restore_needs_a_new_login(client, session, net):
    headers = user_headers(net.master_a)
    assert (await client.get(BOOKINGS, params=DAY, headers=headers)).status_code == 200

    off = await client.patch(f"{TEAM}/users/{net.master_a.id}", json={"is_active": False}, headers=user_headers(net.owner))
    assert off.status_code == 200 and off.json()["is_active"] is False
    assert (await client.get(BOOKINGS, params=DAY, headers=headers)).status_code == 401

    on = await client.patch(f"{TEAM}/users/{net.master_a.id}", json={"is_active": True}, headers=user_headers(net.owner))
    assert on.status_code == 200
    # Увольнение подняло token_version: старый JWT после восстановления не оживает, нужен новый вход
    assert (await client.get(BOOKINGS, params=DAY, headers=headers)).status_code == 401
    await session.refresh(net.master_a)
    assert (await client.get(BOOKINGS, params=DAY, headers=user_headers(net.master_a))).status_code == 200


async def test_dismissal_guards(client, session, net):
    headers = user_headers(net.owner)
    mine = await client.patch(f"{TEAM}/users/{net.owner.id}", json={"is_active": False}, headers=headers)
    assert mine.status_code == 403
    co_owner = await make_user(session, company=net.company, role=UserRole.OWNER)
    assert (await client.patch(f"{TEAM}/users/{co_owner.id}", json={"is_active": False}, headers=headers)).status_code == 403
    # чужая сеть и несуществующий — одинаково 404
    assert (await client.patch(f"{TEAM}/users/{net.x_owner.id}", json={"is_active": False}, headers=headers)).status_code == 404
    assert (await client.patch(f"{TEAM}/users/{uuid.uuid4()}", json={"is_active": False}, headers=headers)).status_code == 404
    await session.refresh(net.x_owner)
    assert net.x_owner.is_active is True


async def test_staff_cannot_touch_team(client, session, net):
    for user in (net.mgr_a, net.master_a):
        h = user_headers(user)
        assert (await client.get(TEAM, headers=h)).status_code == 403
        assert (
            await client.patch(f"{TEAM}/users/{net.mgr_b.id}", json={"is_active": False}, headers=h)
        ).status_code == 403
        assert (
            await client.post(TEAM + "/invites", json={"role": "MASTER", "organization_id": str(net.a.org.id)}, headers=h)
        ).status_code == 403


async def test_team_requires_login(client):
    assert (await client.get(TEAM)).status_code == 401
