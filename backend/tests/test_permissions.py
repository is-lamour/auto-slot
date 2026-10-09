"""Гибкие права (permissions): проверка на эндпоинтах, скрытие телефонов клиентов, команда и защита от эскалации."""

import subprocess
import sys
import uuid

import pytest
from sqlalchemy import func, select, text

from app.core import database
from app.core.permissions import (
    ALL_PERMISSIONS,
    PRESET_MANAGER,
    PRESET_MASTER,
    default_permissions,
    normalize_permissions,
)
from app.core.phone import mask_phone
from app.models import Invite, User, UserRole
from tests.conftest import BACKEND_DIR, TEST_DB_URL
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
PHONE = "+77011234567"


async def staff(session, w, *perms, role=UserRole.MASTER, **kw):
    return await make_user(session, org=w.org, role=role, permissions=list(perms), **kw)


# ───────────────────────────── утилиты ─────────────────────────────


def test_catalog_and_presets():
    assert set(ALL_PERMISSIONS) == {
        "bookings:read", "bookings:write", "bookings:cancel", "clients:view_phone",
        "services:manage", "bays:manage", "schedule:manage", "team:manage",
    }
    assert set(PRESET_MASTER) == {"bookings:read", "bookings:write"}  # без настроек и без телефонов
    assert set(PRESET_MANAGER) == set(ALL_PERMISSIONS) - {"team:manage"}
    # бэкфилл миграции сохраняет прежнее поведение: у старых мастеров были отмена и телефоны
    assert {"bookings:cancel", "clients:view_phone"} <= set(default_permissions("MASTER"))
    assert default_permissions("OWNER") == []


def test_normalize_permissions_dedupes_and_orders():
    assert normalize_permissions(["team:manage", "bookings:read", "bookings:read"]) == ["bookings:read", "team:manage"]
    with pytest.raises(ValueError):
        normalize_permissions(["bookings:read", "root:all"])


def test_mask_phone():
    assert mask_phone("+77011234567") == "+770••••••67"
    assert "1234" not in mask_phone("+77011234567")
    assert mask_phone("+7123") == "•••••"  # короткое значение скрывается целиком


# ───────────────────────────── права на эндпоинтах ─────────────────────────────

SERVICE = {"name": "Диагностика", "price": 5000, "duration_minutes": 30}

# (метод, путь, тело, какие права открывают эндпоинт — достаточно любого)
ENDPOINTS = [
    ("GET", BOOKINGS, None, {"bookings:read"}),
    ("GET", "/api/v1/admin/work-bays", None, {"bookings:read", "bookings:write", "bookings:cancel", "bays:manage"}),
    ("GET", "/api/v1/admin/services", None, {"bookings:read", "bookings:write", "bookings:cancel", "services:manage"}),
    ("POST", "/api/v1/admin/services", SERVICE, {"services:manage"}),
    ("POST", "/api/v1/admin/work-bays", {"name": "Пост 9"}, {"bays:manage"}),
    ("GET", "/api/v1/admin/schedule", None, {"schedule:manage"}),
    ("GET", TEAM, None, {"team:manage"}),
]


@pytest.mark.parametrize("method,path,body,opens", ENDPOINTS, ids=[f"{m} {p.split('/api/v1')[1]}" for m, p, _, _ in ENDPOINTS])
async def test_each_endpoint_needs_its_permission(client, session, method, path, body, opens):
    w = await make_world(session)
    kwargs = {"params": DAY} if path == BOOKINGS else {}
    for perm in ALL_PERMISSIONS:
        user = await staff(session, w, perm)
        r = await client.request(method, path, json=body, headers=user_headers(user), **kwargs)
        if perm in opens:
            assert r.status_code in (200, 201), (perm, r.status_code, r.text)
        else:
            assert r.status_code == 403 and r.json()["code"] == "permission_denied", (perm, r.status_code, r.text)


async def test_user_without_any_permission_can_do_nothing(client, session):
    w = await make_world(session)
    user = await staff(session, w)  # пустой список
    headers = user_headers(user)
    assert (await client.get(ME, headers=headers)).status_code == 200  # профиль виден всегда
    for path in (BOOKINGS, "/api/v1/admin/services", "/api/v1/admin/work-bays", "/api/v1/admin/schedule", TEAM):
        assert (await client.get(path, params=DAY if path == BOOKINGS else None, headers=headers)).status_code == 403


async def test_organization_settings_stay_owner_only_whatever_the_permissions(client, session):
    w = await make_world(session)
    user = await staff(session, w, *ALL_PERMISSIONS, role=UserRole.MANAGER)  # все права, но не владелец
    headers = user_headers(user)
    assert (await client.get("/api/v1/admin/organization", headers=headers)).status_code == 403
    assert (await client.patch("/api/v1/admin/organization", json={"name": "Хак"}, headers=headers)).status_code == 403


async def test_owner_and_telegram_session_have_every_permission(client, session):
    w = await make_world(session)
    owner = await make_user(session, org=w.org, role=UserRole.OWNER)
    for headers in (user_headers(owner), await auth_headers(client, session, w)):
        me = (await client.get(ME, headers=headers)).json()
        assert me["permissions"] == list(ALL_PERMISSIONS)
        assert (await client.get(TEAM, headers=headers)).status_code == 200


async def test_status_changes_map_to_write_and_cancel(client, session):
    w = await make_world(session)
    writer = await staff(session, w, "bookings:read", "bookings:write")
    canceller = await staff(session, w, "bookings:read", "bookings:cancel")

    async def patch(user, booking, status):
        return await client.patch(
            f"{BOOKINGS}/{booking.id}/status", json={"status": status}, headers=user_headers(user)
        )

    b1 = await make_booking(session, w, start=local_dt(TUESDAY, "10:00"))
    assert (await patch(writer, b1, "cancelled")).status_code == 403  # отмена — отдельное право
    assert (await patch(writer, b1, "rejected")).status_code == 403
    assert (await patch(canceller, b1, "confirmed")).status_code == 403  # подтверждение — право записи
    assert (await patch(writer, b1, "confirmed")).status_code == 200
    assert (await patch(writer, b1, "completed")).status_code == 200

    b2 = await make_booking(session, w, bay=1, start=local_dt(TUESDAY, "11:00"))
    assert (await patch(canceller, b2, "rejected")).status_code == 200


async def test_quick_booking_needs_write(client, session):
    w = await make_world(session)
    body = {"service_id": str(w.s30.id), "date": TUESDAY.isoformat(), "time": "12:00"}
    reader = await staff(session, w, "bookings:read")
    assert (await client.post(f"{BOOKINGS}/quick", json=body, headers=user_headers(reader))).status_code == 403
    writer = await staff(session, w, "bookings:write")
    assert (await client.post(f"{BOOKINGS}/quick", json=body, headers=user_headers(writer))).status_code == 201


async def test_me_exposes_permissions_title_and_branch_scope(client, session):
    w = await make_world(session)
    user = await staff(session, w, "bookings:read", "clients:view_phone", title="Мастер-приёмщик")
    me = (await client.get(ME, headers=user_headers(user))).json()
    assert me["permissions"] == ["bookings:read", "clients:view_phone"]
    assert me["user"]["title"] == "Мастер-приёмщик" and me["telegram_linked"] is False and me["impersonated"] is False


# ───────────────────────────── скрытие телефонов ─────────────────────────────


async def test_phone_is_masked_server_side_without_view_phone(client, session):
    w = await make_world(session)
    await make_booking(session, w, start=local_dt(TUESDAY, "10:00"), client_phone=PHONE)
    blind = await staff(session, w, "bookings:read")
    seeing = await staff(session, w, "bookings:read", "clients:view_phone")

    hidden = await client.get(BOOKINGS, params=DAY, headers=user_headers(blind))
    shown = await client.get(BOOKINGS, params=DAY, headers=user_headers(seeing))

    row = hidden.json()[0]
    assert row["client_phone_hidden"] is True and row["client_phone"] == mask_phone(PHONE)
    assert PHONE not in hidden.text and "1234567" not in hidden.text  # настоящего номера в ответе нет вообще
    assert shown.json()[0]["client_phone"] == PHONE and shown.json()[0]["client_phone_hidden"] is False


async def test_owner_sees_phone_and_booking_without_phone_is_not_hidden(client, session):
    w = await make_world(session)
    await make_booking(session, w, start=local_dt(TUESDAY, "10:00"), client_phone=PHONE)
    await make_booking(session, w, bay=1, start=local_dt(TUESDAY, "11:00"), client_phone=None)
    owner = await make_user(session, org=w.org, role=UserRole.OWNER)
    blind = await staff(session, w, "bookings:read")

    rows = (await client.get(BOOKINGS, params=DAY, headers=user_headers(owner))).json()
    assert {r["client_phone"] for r in rows} == {PHONE, None} and not any(r["client_phone_hidden"] for r in rows)
    blind_rows = (await client.get(BOOKINGS, params=DAY, headers=user_headers(blind))).json()
    by_phone = {r["client_phone_hidden"]: r for r in blind_rows}
    assert by_phone[False]["client_phone"] is None  # телефона нет — скрывать нечего
    assert by_phone[True]["client_phone"] == mask_phone(PHONE)


async def test_phone_masked_in_quick_booking_and_status_responses(client, session):
    w = await make_world(session)
    user = await staff(session, w, "bookings:read", "bookings:write", "bookings:cancel")
    headers = user_headers(user)

    quick = await client.post(
        f"{BOOKINGS}/quick",
        json={"service_id": str(w.s30.id), "date": TUESDAY.isoformat(), "time": "12:00", "client_phone": PHONE},
        headers=headers,
    )
    assert quick.status_code == 201 and quick.json()["client_phone_hidden"] is True and PHONE not in quick.text

    changed = await client.patch(f"{BOOKINGS}/{quick.json()['id']}/status", json={"status": "cancelled"}, headers=headers)
    assert changed.status_code == 200 and PHONE not in changed.text and changed.json()["client_phone_hidden"] is True
    # а в БД номер сохранён настоящий
    saved = await session.scalar(text("select client_phone from bookings"))
    assert saved == PHONE


async def test_history_statuses_filter_also_masks(client, session):
    w = await make_world(session)
    from app.models import BookingStatus

    await make_booking(session, w, start=local_dt(TUESDAY, "10:00"), client_phone=PHONE, status=BookingStatus.COMPLETED)
    blind = await staff(session, w, "bookings:read")
    r = await client.get(BOOKINGS, params={**DAY, "status": "completed"}, headers=user_headers(blind))
    assert r.status_code == 200 and PHONE not in r.text


# ───────────────────────────── команда: права и должности ─────────────────────────────


@pytest.fixture
async def shop(session):
    w = await make_world(session)
    owner = await make_user(session, org=w.org, role=UserRole.OWNER)
    return w, owner


async def invite_and_register(client, owner_headers, w, *, phone, body_extra=None, name="Сотрудник"):
    body = {"role": "MASTER", "organization_id": str(w.org.id), "phone": phone, **(body_extra or {})}
    r = await client.post(f"{TEAM}/invites", json=body, headers=owner_headers)
    assert r.status_code == 201, r.text
    token = r.json()["invite_url"].split("token=")[1]
    reg = await client.post(ACCEPT, json={"token": token, "full_name": name, "password": "password-123"})
    assert reg.status_code == 201, reg.text
    return {"Authorization": f"Bearer {reg.json()['access_token']}"}


async def test_invite_with_title_and_permissions_registers_user_with_them(client, session, shop):
    w, owner = shop
    headers = await invite_and_register(
        client, user_headers(owner), w, phone="+7 702 111 22 33",
        body_extra={"title": "  Диагност   2 разряда ", "permissions": ["bookings:write", "bookings:read", "bookings:read"]},
    )
    user = await session.scalar(select(User).where(User.phone == "+77021112233"))
    assert user.title == "Диагност 2 разряда" and user.permissions == ["bookings:read", "bookings:write"]
    me = (await client.get(ME, headers=headers)).json()
    assert me["permissions"] == ["bookings:read", "bookings:write"] and me["user"]["title"] == "Диагност 2 разряда"
    # телефоны клиентов такому мастеру не отдаются
    await make_booking(session, w, start=local_dt(TUESDAY, "10:00"), client_phone=PHONE)
    assert PHONE not in (await client.get(BOOKINGS, params=DAY, headers=headers)).text


async def test_invite_without_permissions_uses_role_defaults(client, session, shop):
    w, owner = shop
    await invite_and_register(client, user_headers(owner), w, phone="+7 702 111 22 33")
    user = await session.scalar(select(User).where(User.phone == "+77021112233"))
    assert user.permissions == default_permissions("MASTER")


async def test_unknown_permission_is_rejected(client, session, shop):
    w, owner = shop
    r = await client.post(
        f"{TEAM}/invites",
        json={"role": "MASTER", "organization_id": str(w.org.id), "permissions": ["bookings:read", "root:all"]},
        headers=user_headers(owner),
    )
    assert r.status_code == 422
    assert await session.scalar(select(func.count()).select_from(Invite)) == 0


async def test_owner_edits_title_and_permissions_and_they_apply_instantly(client, session, shop):
    w, owner = shop
    master = await staff(session, w, "bookings:read", "bookings:write")
    headers = user_headers(master)
    assert (await client.get("/api/v1/admin/services", headers=headers)).status_code == 200  # любые права записей
    assert (await client.get("/api/v1/admin/schedule", headers=headers)).status_code == 403

    r = await client.patch(
        f"{TEAM}/users/{master.id}",
        json={"title": "Администратор", "permissions": ["schedule:manage", "bookings:read", "schedule:manage"]},
        headers=user_headers(owner),
    )

    assert r.status_code == 200, r.text
    assert r.json()["title"] == "Администратор" and r.json()["permissions"] == ["bookings:read", "schedule:manage"]
    assert (await client.get("/api/v1/admin/schedule", headers=headers)).status_code == 200
    assert (await client.post(f"{BOOKINGS}/quick", json={"service_id": str(w.s30.id), "date": TUESDAY.isoformat(), "time": "12:00"}, headers=headers)).status_code == 403


@pytest.mark.parametrize(
    "body",
    [{}, {"permissions": None}, {"is_active": None}, {"permissions": ["nope"]}, {"unknown": 1}],
)
async def test_user_update_validation(client, session, shop, body):
    w, owner = shop
    master = await staff(session, w, "bookings:read")
    r = await client.patch(f"{TEAM}/users/{master.id}", json=body, headers=user_headers(owner))
    assert r.status_code == 422


async def test_clearing_title_and_permissions(client, session, shop):
    w, owner = shop
    master = await staff(session, w, "bookings:read", title="Старая должность")
    r = await client.patch(f"{TEAM}/users/{master.id}", json={"title": "", "permissions": []}, headers=user_headers(owner))
    assert r.status_code == 200 and r.json()["title"] is None and r.json()["permissions"] == []


async def test_team_lists_title_permissions_and_full_set_for_owner(client, session, shop):
    w, owner = shop
    await staff(session, w, "bookings:read", title="Диагност")
    users = (await client.get(TEAM, headers=user_headers(owner))).json()["users"]
    by_title = {u["title"]: u for u in users}
    assert by_title["Диагност"]["permissions"] == ["bookings:read"]
    owner_row = next(u for u in users if u["id"] == str(owner.id))
    assert owner_row["permissions"] == list(ALL_PERMISSIONS)


# ───────────────────────────── эскалация и зона ─────────────────────────────


async def test_staff_with_team_manage_manages_only_own_branch_and_cannot_escalate(client, session):
    company = await make_company(session)
    a = await make_world(session, slug="net-a", company_id=company.id)
    b = await make_world(session, slug="net-b", company_id=company.id)
    boss_perms = ["bookings:read", "bookings:write", "clients:view_phone", "team:manage"]
    boss = await staff(session, a, *boss_perms, role=UserRole.MANAGER)
    junior = await staff(session, a, "bookings:read")
    elder = await staff(session, a, "bookings:read", "services:manage")
    foreign = await staff(session, b, "bookings:read")
    owner = await make_user(session, company=company, role=UserRole.OWNER)
    h = user_headers(boss)

    # видит свою точку, но не соседнюю и не владельца сети
    ids = {u["id"] for u in (await client.get(TEAM, headers=h)).json()["users"]}
    assert ids == {str(boss.id), str(junior.id), str(elder.id)} and str(owner.id) not in ids

    # выдать можно только своё
    ok = await client.patch(f"{TEAM}/users/{junior.id}", json={"permissions": ["bookings:read", "bookings:write"]}, headers=h)
    assert ok.status_code == 200
    up = await client.patch(f"{TEAM}/users/{junior.id}", json={"permissions": ["services:manage"]}, headers=h)
    assert up.status_code == 403
    invite_up = await client.post(
        f"{TEAM}/invites", json={"role": "MASTER", "organization_id": str(a.org.id), "permissions": ["schedule:manage"]}, headers=h
    )
    assert invite_up.status_code == 403
    invite_ok = await client.post(
        f"{TEAM}/invites", json={"role": "MASTER", "organization_id": str(a.org.id), "permissions": ["bookings:read"]}, headers=h
    )
    assert invite_ok.status_code == 201

    # нельзя трогать сотрудника с правами шире своих, соседнюю точку, владельца и самого себя
    assert (await client.patch(f"{TEAM}/users/{elder.id}", json={"is_active": False}, headers=h)).status_code == 403
    assert (await client.patch(f"{TEAM}/users/{foreign.id}", json={"is_active": False}, headers=h)).status_code == 404
    assert (await client.patch(f"{TEAM}/users/{owner.id}", json={"is_active": False}, headers=h)).status_code == 404
    assert (await client.patch(f"{TEAM}/users/{boss.id}", json={"permissions": list(ALL_PERMISSIONS)}, headers=h)).status_code == 403
    sibling = await client.post(
        f"{TEAM}/invites", json={"role": "MASTER", "organization_id": str(b.org.id)}, headers=h
    )
    assert sibling.status_code == 404
    assert (await client.patch(f"{TEAM}/users/{junior.id}", json={"is_active": False}, headers=h)).status_code == 200


async def test_team_manage_holder_cannot_dismiss_a_branch_owner(client, session):
    w = await make_world(session)
    boss = await staff(session, w, *ALL_PERMISSIONS, role=UserRole.MANAGER)
    station_owner = await make_user(session, org=w.org, role=UserRole.OWNER)
    r = await client.patch(f"{TEAM}/users/{station_owner.id}", json={"is_active": False}, headers=user_headers(boss))
    assert r.status_code == 403


async def test_session_of_company_owner_keeps_role_and_all_permissions_when_switching_branches(client, session):
    """Переключение филиала меняет только контекст: роль и права владельца сети не «деградируют» до роли точки."""
    company = await make_company(session)
    a = await make_world(session, slug="net-a", company_id=company.id)
    b = await make_world(session, slug="net-b", company_id=company.id)
    owner = await make_user(session, company=company, role=UserRole.OWNER)
    for branch in (a, b, a):
        me = (await client.get(ME, headers=user_headers(owner, branch.org))).json()
        assert me["id"] == str(branch.org.id) and me["role"] == "OWNER" and me["permissions"] == list(ALL_PERMISSIONS)
        assert {x["id"] for x in me["branches"]} == {str(a.org.id), str(b.org.id)}
    # один и тот же токен работает для всех филиалов
    assert user_headers(owner, a.org)["Authorization"] == user_headers(owner, b.org)["Authorization"]


# ───────────────────────────── бэкфилл миграции 0015 ─────────────────────────────


def _alembic(*args: str) -> None:
    import os

    env = {**os.environ, "DATABASE_URL": TEST_DB_URL}
    subprocess.run([sys.executable, "-m", "alembic", *args], cwd=BACKEND_DIR, env=env, check=True, capture_output=True)


async def test_migration_0015_backfills_permissions_by_role(session):
    """0014 -> данные -> 0015: существующие MANAGER/MASTER сохраняют прежние возможности, OWNER остаётся без списка."""
    w = await make_world(session)
    ids = {r: uuid.uuid4() for r in ("OWNER", "MANAGER", "MASTER")}
    await session.close()
    try:
        _alembic("downgrade", "0014")
        async with database.engine.begin() as conn:
            for i, (role, uid) in enumerate(ids.items()):
                await conn.execute(
                    text(
                        "INSERT INTO users (id, phone, password_hash, full_name, organization_id, role) "
                        "VALUES (:id, :phone, 'x', :name, :org, :role)"
                    ),
                    {"id": uid, "phone": f"+7799000000{i}", "name": role, "org": w.org.id, "role": role},
                )
            await conn.execute(
                text(
                    "INSERT INTO invites (token_hash, organization_id, role, expires_at) "
                    "VALUES (:h, :org, 'MASTER', now() + interval '1 day')"
                ),
                {"h": "h" * 64, "org": w.org.id},
            )
        _alembic("upgrade", "head")
        async with database.engine.connect() as conn:
            rows = {r.role: r for r in (await conn.execute(text("SELECT role, permissions, title FROM users"))).all()}
            invite_perms = (await conn.execute(text("SELECT permissions FROM invites"))).scalar_one()
    finally:
        _alembic("upgrade", "head")

    assert rows["OWNER"].permissions == []  # владельцу список не нужен: ему доступно всё
    assert set(rows["MANAGER"].permissions) == set(PRESET_MANAGER)
    assert set(rows["MASTER"].permissions) == set(default_permissions("MASTER"))
    assert set(invite_perms) == set(default_permissions("MASTER"))
    assert all(r.title is None for r in rows.values())
