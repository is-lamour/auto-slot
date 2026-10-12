"""Раздел 29: удаление сотрудников, повторный показ и перевыпуск приглашений, сброс пароля, отзыв сессий."""

import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlparse

import pytest
from pydantic import SecretStr
from sqlalchemy import func, select

from app.core import database, security
from app.core.config import get_settings
from app.models import AdminLoginToken, Booking, Invite, User, UserRole
from app.services import auth_service
from tests.factories import (
    PASSWORD,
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
AUTH_API = "/api/v1/admin/auth"
SA = "/api/v1/superadmin"
ME = f"{AUTH_API}/me"
LOGIN = f"{AUTH_API}/login"
ACCEPT = "/api/v1/invites/accept"
KEY = "s" * 40
SA_AUTH = {"Authorization": f"Bearer {KEY}"}
NEW_PASSWORD = "brand-new-pass-2"
TUESDAY = next_weekday(1)


def tok(url: str) -> str:
    return parse_qs(urlparse(url).query)["token"][0]


async def fresh(model, pk):
    """Строка из БД мимо identity map тестовой сессии (None — строки нет)."""
    async with database.SessionLocal() as s:
        return await s.get(model, pk)


@pytest.fixture(autouse=True)
def _settings(monkeypatch):
    monkeypatch.setattr(get_settings(), "superadmin_api_key", SecretStr(KEY))
    monkeypatch.setattr(get_settings(), "jwt_secret", SecretStr("j" * 40))
    monkeypatch.setattr(get_settings(), "admin_base_url", "https://app.autoslot.kz")


class Net:
    """Сеть из двух филиалов, владелец сети, сотрудники и чужая сеть со своим владельцем."""


@pytest.fixture
async def net(session):
    n = Net()
    n.company = await make_company(session, name="Denso Service", slug="denso")
    n.a = await make_world(session, slug="denso-a", company_id=n.company.id)
    n.b = await make_world(session, slug="denso-b", company_id=n.company.id)
    n.owner = await make_user(session, company=n.company, role=UserRole.OWNER)
    n.mgr_a = await make_user(session, org=n.a.org, role=UserRole.MANAGER)
    n.master_a = await make_user(session, org=n.a.org, role=UserRole.MASTER)
    n.master_b = await make_user(session, org=n.b.org, role=UserRole.MASTER)
    n.other_company = await make_company(session, name="Чужая сеть", slug="chuzhaya")
    n.x = await make_world(session, slug="chuzhaya-x", company_id=n.other_company.id)
    n.x_owner = await make_user(session, company=n.other_company, role=UserRole.OWNER)
    n.x_master = await make_user(session, org=n.x.org, role=UserRole.MASTER)
    return n


async def _invite(client, headers, org, **extra) -> dict:
    r = await client.post(
        f"{TEAM}/invites", json={"role": "MASTER", "organization_id": str(org.id), **extra}, headers=headers
    )
    assert r.status_code == 201, r.text
    return r.json()


async def _reset_link(client, headers, user) -> dict:
    r = await client.post(f"{TEAM}/users/{user.id}/reset-password-link", headers=headers)
    assert r.status_code == 201, r.text
    return r.json()


# ───────────────────────────── версия сессий (token_version) ─────────────────────────────


async def test_jwt_carries_token_version_and_old_jwt_without_it_still_works(client, session, net):
    token, _ = auth_service.token_for_user(net.master_a)
    assert security.decode_session(token).token_version == 0
    assert (await client.get(ME, headers={"Authorization": f"Bearer {token}"})).status_code == 200

    # JWT, выданный до миграции: поля tv нет — это версия 0, деплой никого не разлогинивает
    import jwt as pyjwt

    now = datetime.now(timezone.utc)
    legacy = pyjwt.encode(
        {"sub": str(net.master_a.id), "aud": security.AUDIENCE, "v": 2, "iat": now, "exp": now + timedelta(hours=1)},
        "j" * 40,
        algorithm=security.ALGORITHM,
    )
    assert (await client.get(ME, headers={"Authorization": f"Bearer {legacy}"})).status_code == 200

    net.master_a.token_version = 1
    await session.commit()
    assert (await client.get(ME, headers={"Authorization": f"Bearer {legacy}"})).status_code == 401
    assert (await client.get(ME, headers={"Authorization": f"Bearer {token}"})).status_code == 401
    assert (await client.get(ME, headers=user_headers(net.master_a))).status_code == 200


async def test_token_version_does_not_affect_other_users(client, session, net):
    net.master_a.token_version = 5
    await session.commit()
    assert (await client.get(ME, headers=user_headers(net.mgr_a))).status_code == 200
    assert (await client.get(ME, headers=user_headers(net.owner))).status_code == 200


# ───────────────────────────── сброс пароля: владелец ─────────────────────────────


async def test_owner_reset_link_sets_new_password_and_revokes_old_sessions(client, session, net):
    old_headers = user_headers(net.master_a)
    assert (await client.get(ME, headers=old_headers)).status_code == 200

    link = await _reset_link(client, user_headers(net.owner), net.master_a)
    assert link["reset_url"].startswith("https://app.autoslot.kz/auth/reset-password?token=")
    expires = datetime.fromisoformat(link["expires_at"])
    assert timedelta(hours=23, minutes=59) < expires - datetime.now(timezone.utc) <= timedelta(hours=24)
    # выдача ссылки сама по себе сессию не трогает и пароль не меняет
    assert (await client.get(ME, headers=old_headers)).status_code == 200

    token = tok(link["reset_url"])
    preview = await client.post(f"{AUTH_API}/reset-password/preview", json={"token": token})
    assert preview.status_code == 200 and preview.json() == {"full_name": net.master_a.full_name}
    # предпросмотр ссылку не расходует
    done = await client.post(f"{AUTH_API}/reset-password", json={"token": token, "password": NEW_PASSWORD})
    assert done.status_code == 204, done.text

    assert (await client.get(ME, headers=old_headers)).status_code == 401
    phone = net.master_a.phone
    assert (await client.post(LOGIN, json={"phone": phone, "password": PASSWORD})).status_code == 401
    fresh = await client.post(LOGIN, json={"phone": phone, "password": NEW_PASSWORD})
    assert fresh.status_code == 200
    assert (await client.get(ME, headers={"Authorization": f"Bearer {fresh.json()['access_token']}"})).status_code == 200


async def test_reset_token_is_single_use_and_only_hash_is_stored(client, session, net):
    link = await _reset_link(client, user_headers(net.owner), net.master_a)
    token = tok(link["reset_url"])
    row = await session.scalar(select(AdminLoginToken).where(AdminLoginToken.user_id == net.master_a.id))
    assert row.purpose == "password_reset" and row.token_hash == security.hash_token(token) != token

    assert (await client.post(f"{AUTH_API}/reset-password", json={"token": token, "password": NEW_PASSWORD})).status_code == 204
    again = await client.post(f"{AUTH_API}/reset-password", json={"token": token, "password": "another-pass-3"})
    assert again.status_code == 404 and again.json()["code"] == "invalid_reset_link"
    assert (await client.post(f"{AUTH_API}/reset-password/preview", json={"token": token})).status_code == 404
    assert (await client.post(LOGIN, json={"phone": net.master_a.phone, "password": NEW_PASSWORD})).status_code == 200


async def test_new_reset_link_replaces_the_previous_one(client, session, net):
    headers = user_headers(net.owner)
    first = tok((await _reset_link(client, headers, net.master_a))["reset_url"])
    second = tok((await _reset_link(client, headers, net.master_a))["reset_url"])
    assert first != second
    assert (await client.post(f"{AUTH_API}/reset-password/preview", json={"token": first})).status_code == 404
    assert (await client.post(f"{AUTH_API}/reset-password/preview", json={"token": second})).status_code == 200


async def test_expired_unknown_and_weak_password(client, session, net):
    token = tok((await _reset_link(client, user_headers(net.owner), net.master_a))["reset_url"])
    weak = await client.post(f"{AUTH_API}/reset-password", json={"token": token, "password": "short"})
    assert weak.status_code == 422
    # неудачная попытка ссылку не сжигает
    assert (await client.post(f"{AUTH_API}/reset-password/preview", json={"token": token})).status_code == 200

    row = await session.scalar(select(AdminLoginToken).where(AdminLoginToken.user_id == net.master_a.id))
    row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    await session.commit()
    late = await client.post(f"{AUTH_API}/reset-password", json={"token": token, "password": NEW_PASSWORD})
    assert late.status_code == 404 and late.json()["code"] == "invalid_reset_link"
    unknown = await client.post(f"{AUTH_API}/reset-password", json={"token": "x" * 43, "password": NEW_PASSWORD})
    assert unknown.status_code == 404
    assert (await client.post(LOGIN, json={"phone": net.master_a.phone, "password": PASSWORD})).status_code == 200


async def test_reset_token_is_not_a_login_link_and_login_link_is_not_a_reset_token(client, session, net):
    reset = tok((await _reset_link(client, user_headers(net.owner), net.master_a))["reset_url"])
    assert (await client.post(f"{AUTH_API}/verify-magic-link", json={"token": reset})).status_code == 401
    assert (await client.post(f"{AUTH_API}/preview-magic-link", json={"token": reset})).status_code == 401
    # попытка войти по ссылке сброса её не сжигает
    assert (await client.post(f"{AUTH_API}/reset-password/preview", json={"token": reset})).status_code == 200

    login_token, _ = await auth_service.issue_user_token(session, net.master_a)
    await session.commit()
    r = await client.post(f"{AUTH_API}/reset-password", json={"token": login_token, "password": NEW_PASSWORD})
    assert r.status_code == 404
    assert (await client.post(LOGIN, json={"phone": net.master_a.phone, "password": PASSWORD})).status_code == 200


async def test_reset_also_kills_unused_login_links(client, session, net):
    login_token, _ = await auth_service.issue_user_token(session, net.master_a)
    await session.commit()
    reset = tok((await _reset_link(client, user_headers(net.owner), net.master_a))["reset_url"])
    assert (await client.post(f"{AUTH_API}/reset-password", json={"token": reset, "password": NEW_PASSWORD})).status_code == 204
    assert (await client.post(f"{AUTH_API}/verify-magic-link", json={"token": login_token})).status_code == 401


async def test_dismissed_user_cannot_get_or_use_a_reset_link(client, session, net):
    headers = user_headers(net.owner)
    token = tok((await _reset_link(client, headers, net.master_a))["reset_url"])
    await client.patch(f"{TEAM}/users/{net.master_a.id}", json={"is_active": False}, headers=headers)

    r = await client.post(f"{TEAM}/users/{net.master_a.id}/reset-password-link", headers=headers)
    assert r.status_code == 409
    used = await client.post(f"{AUTH_API}/reset-password", json={"token": token, "password": NEW_PASSWORD})
    assert used.status_code == 404


# ───────────────────────────── права на сброс пароля и удаление ─────────────────────────────


@pytest.mark.parametrize("action", ["reset", "delete"])
async def test_foreign_owner_gets_404_for_someone_elses_employee(client, session, net, action):
    """Чужой сотрудник неотличим от несуществующего (конвенция /admin/*: 404, а не 403)."""
    headers = user_headers(net.x_owner)
    if action == "reset":
        r = await client.post(f"{TEAM}/users/{net.master_a.id}/reset-password-link", headers=headers)
        unknown = await client.post(f"{TEAM}/users/{uuid.uuid4()}/reset-password-link", headers=headers)
    else:
        r = await client.delete(f"{TEAM}/users/{net.master_a.id}", headers=headers)
        unknown = await client.delete(f"{TEAM}/users/{uuid.uuid4()}", headers=headers)
    assert r.status_code == 404 and unknown.status_code == 404
    assert r.json() == unknown.json()
    assert await fresh(User, net.master_a.id) is not None
    assert await session.scalar(select(func.count()).select_from(AdminLoginToken)) == 0


@pytest.mark.parametrize("action", ["reset", "delete"])
async def test_owner_and_self_are_protected(client, session, net, action):
    solo = await make_world(session, slug="solo")
    owner1 = await make_user(session, org=solo.org, role=UserRole.OWNER)
    owner2 = await make_user(session, org=solo.org, role=UserRole.OWNER)
    headers = user_headers(owner1)

    async def call(user_id):
        if action == "reset":
            return await client.post(f"{TEAM}/users/{user_id}/reset-password-link", headers=headers)
        return await client.delete(f"{TEAM}/users/{user_id}", headers=headers)

    assert (await call(owner1.id)).status_code == 403  # себя
    assert (await call(owner2.id)).status_code == 403  # другого владельца — только администратор платформы
    assert await session.scalar(select(func.count()).select_from(User).where(User.organization_id == solo.org.id)) == 2


@pytest.mark.parametrize("action", ["reset", "delete"])
async def test_team_manager_limits(client, session, net, action):
    """Сотрудник с team:manage: только свой филиал и только те, чьи права не шире его собственных."""
    lead = await make_user(
        session, org=net.a.org, role=UserRole.MANAGER, permissions=["bookings:read", "team:manage"]
    )
    junior = await make_user(session, org=net.a.org, role=UserRole.MASTER, permissions=["bookings:read"])
    headers = user_headers(lead)

    async def call(user):
        if action == "reset":
            return await client.post(f"{TEAM}/users/{user.id}/reset-password-link", headers=headers)
        return await client.delete(f"{TEAM}/users/{user.id}", headers=headers)

    assert (await call(net.mgr_a)).status_code == 403  # права шире, чем у lead
    assert (await call(net.master_b)).status_code == 404  # другой филиал той же сети
    assert (await call(junior)).status_code in (201, 204)


@pytest.mark.parametrize("path", ["users/{u}/reset-password-link", "invites/{u}/reissue"])
async def test_without_team_permission_is_403(client, session, net, path):
    r = await client.post(f"{TEAM}/{path.format(u=net.mgr_a.id)}", headers=user_headers(net.master_a))
    assert r.status_code == 403 and r.json()["code"] == "permission_denied"
    assert (await client.delete(f"{TEAM}/users/{net.mgr_a.id}", headers=user_headers(net.master_a))).status_code == 403
    assert (await client.delete(f"{TEAM}/users/{net.mgr_a.id}")).status_code == 401


async def test_telegram_session_owner_manages_staff_of_its_own_sto(client, session, net):
    headers = await auth_headers(client, session, net.a)
    assert (await client.post(f"{TEAM}/users/{net.master_a.id}/reset-password-link", headers=headers)).status_code == 201
    assert (await client.delete(f"{TEAM}/users/{net.master_b.id}", headers=headers)).status_code == 404
    assert (await client.delete(f"{TEAM}/users/{net.master_a.id}", headers=headers)).status_code == 204


# ───────────────────────────── удаление сотрудника и увольнение ─────────────────────────────


async def test_delete_user_keeps_bookings_and_frees_phone_and_telegram(client, session, net):
    booking = await make_booking(session, net.a, start=local_dt(TUESDAY, "10:00"))
    victim = await make_user(session, org=net.a.org, role=UserRole.MASTER, telegram_user_id=555_001)
    victim_id, phone = victim.id, victim.phone
    headers = user_headers(victim)
    done = await client.patch(
        f"/api/v1/admin/bookings/{booking.id}/status", json={"status": "confirmed"}, headers=headers
    )
    assert done.status_code == 200
    await auth_service.issue_user_token(session, victim)
    await _reset_link(client, user_headers(net.owner), victim)
    sa = await client.post(f"{SA}/users/{victim_id}/reset-invite", headers=SA_AUTH)
    assert sa.status_code == 201
    await session.commit()

    r = await client.delete(f"{TEAM}/users/{victim_id}", headers=user_headers(net.owner))
    assert r.status_code == 204, r.text

    assert await fresh(User, victim_id) is None
    assert await session.scalar(select(func.count()).select_from(AdminLoginToken).where(AdminLoginToken.user_id == victim_id)) == 0
    assert await session.scalar(select(func.count()).select_from(Invite).where(Invite.user_id == victim_id)) == 0
    # история записей на сотрудника не ссылается и остаётся
    kept = await fresh(Booking, booking.id)
    assert kept is not None and kept.status.value == "confirmed"
    # сессия и пароль больше не работают
    assert (await client.get(ME, headers=headers)).status_code == 401
    assert (await client.post(LOGIN, json={"phone": phone, "password": PASSWORD})).status_code == 401
    assert (await client.delete(f"{TEAM}/users/{victim_id}", headers=user_headers(net.owner))).status_code == 404
    team = (await client.get(TEAM, headers=user_headers(net.owner))).json()
    assert str(victim_id) not in {u["id"] for u in team["users"]}

    # номер и Telegram свободны: того же человека можно пригласить заново
    invite = await _invite(client, user_headers(net.owner), net.a.org, phone=phone)
    again = await client.post(ACCEPT, json={"token": tok(invite["invite_url"]), "full_name": "Снова Мастер", "password": PASSWORD})
    assert again.status_code == 201, again.text
    reborn = await session.scalar(select(User).where(User.phone == phone))
    await auth_service.link_telegram(session, reborn, 555_001)


async def test_dismissal_is_soft_and_differs_from_deletion(client, session, net):
    """Увольнение (архивация): аккаунт остаётся в списке, вход закрыт, восстановление возможно."""
    headers = user_headers(net.owner)
    off = await client.patch(f"{TEAM}/users/{net.master_a.id}", json={"is_active": False}, headers=headers)
    assert off.status_code == 200
    team = (await client.get(TEAM, headers=headers)).json()
    row = next(u for u in team["users"] if u["id"] == str(net.master_a.id))
    assert row["is_active"] is False
    assert (await client.post(LOGIN, json={"phone": net.master_a.phone, "password": PASSWORD})).status_code == 401

    on = await client.patch(f"{TEAM}/users/{net.master_a.id}", json={"is_active": True}, headers=headers)
    assert on.status_code == 200
    assert (await client.post(LOGIN, json={"phone": net.master_a.phone, "password": PASSWORD})).status_code == 200
    # уволенного тоже можно удалить окончательно
    await client.patch(f"{TEAM}/users/{net.master_a.id}", json={"is_active": False}, headers=headers)
    assert (await client.delete(f"{TEAM}/users/{net.master_a.id}", headers=headers)).status_code == 204


# ───────────────────────────── приглашения: ссылка повторно, перевыпуск, отзыв ─────────────────────────────


async def test_owner_can_see_the_invite_link_again(client, session, net):
    headers = user_headers(net.owner)
    created = await _invite(client, headers, net.a.org, full_name="Новый Мастер")
    again = await client.get(f"{TEAM}/invites/{created['id']}/link", headers=headers)
    assert again.status_code == 200
    assert again.json()["invite_url"] == created["invite_url"]
    assert again.json()["expires_at"] == created["expires_at"]
    # в БД по-прежнему только хэш
    row = await session.get(Invite, uuid.UUID(created["id"]))
    assert row.token_hash == security.hash_token(tok(created["invite_url"]))
    # показ ссылки её не расходует
    ok = await client.post(ACCEPT, json={"token": tok(again.json()["invite_url"]), "full_name": "Новый Мастер", "phone": "+7 702 333 44 55", "password": PASSWORD})
    assert ok.status_code == 201
    assert (await client.get(f"{TEAM}/invites/{created['id']}/link", headers=headers)).status_code == 404


async def test_legacy_random_token_invite_cannot_be_recovered_but_can_be_reissued(client, session, net):
    headers = user_headers(net.owner)
    old, old_token = await auth_service.issue_invite(
        session, role=UserRole.MASTER, company_id=net.company.id, organization_id=net.a.org.id, full_name="Старый"
    )
    await session.commit()
    r = await client.get(f"{TEAM}/invites/{old.id}/link", headers=headers)
    assert r.status_code == 409 and "перевыпустите" in r.json()["detail"].lower()

    new = await client.post(f"{TEAM}/invites/{old.id}/reissue", headers=headers)
    assert new.status_code == 201, new.text
    assert (await client.post("/api/v1/invites/preview", json={"token": old_token})).status_code == 404
    preview = await client.post("/api/v1/invites/preview", json={"token": tok(new.json()["invite_url"])})
    assert preview.status_code == 200 and preview.json()["full_name"] == "Старый"
    assert (await client.get(f"{TEAM}/invites/{new.json()['id']}/link", headers=headers)).status_code == 200


async def test_reissue_keeps_scope_and_restarts_ttl(client, session, net):
    headers = user_headers(net.owner)
    created = await _invite(
        client, headers, net.b.org, full_name="Диагност", phone="+7 702 111 22 33", title="Диагност",
        permissions=["bookings:read"],
    )
    row = await session.get(Invite, uuid.UUID(created["id"]))
    row.expires_at = datetime.now(timezone.utc) + timedelta(hours=1)
    await session.commit()

    new = await client.post(f"{TEAM}/invites/{created['id']}/reissue", headers=headers)
    assert new.status_code == 201, new.text
    assert new.json()["id"] != created["id"] and new.json()["invite_url"] != created["invite_url"]
    left = datetime.fromisoformat(new.json()["expires_at"]) - datetime.now(timezone.utc)
    assert timedelta(hours=47, minutes=59) < left <= timedelta(hours=48)

    assert await fresh(Invite, uuid.UUID(created["id"])) is None
    row = await fresh(Invite, uuid.UUID(new.json()["id"]))
    assert (row.organization_id, row.phone, row.full_name, row.title, row.permissions, row.role) == (
        net.b.org.id, "+77021112233", "Диагност", "Диагност", ["bookings:read"], UserRole.MASTER,
    )
    assert await session.scalar(select(func.count()).select_from(Invite)) == 1
    assert (await client.post("/api/v1/invites/preview", json={"token": tok(created["invite_url"])})).status_code == 404


async def test_revoke_invite_deletes_the_draft_and_kills_the_link(client, session, net):
    headers = user_headers(net.owner)
    created = await _invite(client, headers, net.a.org, phone="+7 702 111 22 33")
    assert (await client.delete(f"{TEAM}/invites/{created['id']}", headers=headers)).status_code == 204
    assert await session.scalar(select(func.count()).select_from(Invite)) == 0
    assert (await client.post("/api/v1/invites/preview", json={"token": tok(created["invite_url"])})).status_code == 404
    assert (await client.get(f"{TEAM}/invites/{created['id']}/link", headers=headers)).status_code == 404
    assert (await client.post(f"{TEAM}/invites/{created['id']}/reissue", headers=headers)).status_code == 404
    assert (await client.get(TEAM, headers=headers)).json()["invites"] == []
    # аккаунта не было и нет: номер свободен
    assert await session.scalar(select(func.count()).select_from(User).where(User.phone == "+77021112233")) == 0


async def test_invite_link_and_reissue_are_scoped(client, session, net):
    created = await _invite(client, user_headers(net.owner), net.a.org)
    foreign = user_headers(net.x_owner)
    assert (await client.get(f"{TEAM}/invites/{created['id']}/link", headers=foreign)).status_code == 404
    assert (await client.post(f"{TEAM}/invites/{created['id']}/reissue", headers=foreign)).status_code == 404
    # приглашение не тронуто
    assert (await client.post("/api/v1/invites/preview", json={"token": tok(created["invite_url"])})).status_code == 200

    # просроченное приглашение из кабинета не видно
    row = await session.get(Invite, uuid.UUID(created["id"]))
    row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    await session.commit()
    assert (await client.get(f"{TEAM}/invites/{created['id']}/link", headers=user_headers(net.owner))).status_code == 404


async def test_owner_invite_link_is_not_exposed_through_the_cabinet(client, session, net):
    """Приглашение владельца (его выдаёт суперадмин) через /admin/team не показывается и не перевыпускается."""
    sa = await client.post(f"{SA}/invites", json={"organization_id": str(net.a.org.id)}, headers=SA_AUTH)
    assert sa.status_code == 201
    lead = await make_user(session, org=net.a.org, role=UserRole.MANAGER, permissions=["team:manage"])
    for headers in (user_headers(lead), user_headers(net.owner)):
        assert (await client.get(f"{TEAM}/invites/{sa.json()['id']}/link", headers=headers)).status_code == 403
        assert (await client.post(f"{TEAM}/invites/{sa.json()['id']}/reissue", headers=headers)).status_code == 403


async def test_team_manager_cannot_take_over_through_a_reset_invite_or_wider_invite(client, session, net):
    lead = await make_user(session, org=net.a.org, role=UserRole.MANAGER, permissions=["bookings:read", "team:manage"])
    headers = user_headers(lead)
    # ссылка «вернуть доступ» менеджера с более широкими правами
    reset = await client.post(f"{SA}/users/{net.mgr_a.id}/reset-invite", headers=SA_AUTH)
    assert (await client.get(f"{TEAM}/invites/{reset.json()['id']}/link", headers=headers)).status_code == 403
    # приглашение с правами шире своих
    wide = await _invite(client, user_headers(net.owner), net.a.org, permissions=["bookings:read", "services:manage"])
    assert (await client.get(f"{TEAM}/invites/{wide['id']}/link", headers=headers)).status_code == 403
    assert (await client.post(f"{TEAM}/invites/{wide['id']}/reissue", headers=headers)).status_code == 403
    own = await _invite(client, headers, net.a.org, permissions=["bookings:read"])
    assert (await client.get(f"{TEAM}/invites/{own['id']}/link", headers=headers)).status_code == 200


async def test_reset_invite_accept_also_revokes_old_sessions(client, session, net):
    old_headers = user_headers(net.master_a)
    reset = await client.post(f"{SA}/users/{net.master_a.id}/reset-invite", headers=SA_AUTH)
    assert reset.status_code == 201
    accepted = await client.post(ACCEPT, json={"token": tok(reset.json()["invite_url"]), "password": NEW_PASSWORD})
    assert accepted.status_code == 201
    assert (await client.get(ME, headers=old_headers)).status_code == 401
    new_headers = {"Authorization": f"Bearer {accepted.json()['access_token']}"}
    assert (await client.get(ME, headers=new_headers)).status_code == 200


# ───────────────────────────── «Забыли пароль?» ─────────────────────────────

FORGOT = f"{AUTH_API}/forgot-password"


async def test_forgot_password_sends_a_reset_link_to_linked_telegram(client, session, net, fake_bot):
    user = await make_user(session, org=net.a.org, role=UserRole.MASTER, telegram_user_id=777_001, full_name="Ерлан")
    r = await client.post(FORGOT, json={"phone": user.phone})
    assert r.status_code == 200 and r.json() == {"message": auth_service.FORGOT_PASSWORD_MESSAGE}

    assert len(fake_bot.sent) == 1
    message = fake_bot.sent[0]
    assert message["chat_id"] == 777_001 and "Ерлан" in message["text"]
    token = message["text"].split("reset-password?token=")[1].split()[0]
    done = await client.post(f"{AUTH_API}/reset-password", json={"token": token, "password": NEW_PASSWORD})
    assert done.status_code == 204
    assert (await client.post(LOGIN, json={"phone": user.phone, "password": NEW_PASSWORD})).status_code == 200


@pytest.mark.parametrize("case", ["no_telegram", "unknown", "malformed", "dismissed", "inactive_sto"])
async def test_forgot_password_answers_the_same_and_sends_nothing(client, session, net, fake_bot, case):
    """Ответ одинаков для любого номера: по нему нельзя узнать, есть ли аккаунт и привязан ли Telegram."""
    phone = "+7 702 999 88 77"
    if case == "no_telegram":
        phone = net.master_a.phone
    elif case == "malformed":
        phone = "abc"
    elif case == "dismissed":
        phone = (await make_user(session, org=net.a.org, role=UserRole.MASTER, telegram_user_id=1, is_active=False)).phone
    elif case == "inactive_sto":
        phone = (await make_user(session, org=net.b.org, role=UserRole.MASTER, telegram_user_id=2)).phone
        net.b.org.is_active = False
        await session.commit()

    r = await client.post(FORGOT, json={"phone": phone})
    assert r.status_code == 200 and r.json() == {"message": auth_service.FORGOT_PASSWORD_MESSAGE}
    assert fake_bot.sent == []
    assert await session.scalar(select(func.count()).select_from(AdminLoginToken)) == 0


async def test_forgot_password_without_bot_or_with_failing_bot_still_answers_200(client, session, net):
    from app.services.telegram_service import telegram
    from tests.conftest import FakeBot

    user = await make_user(session, org=net.a.org, role=UserRole.MASTER, telegram_user_id=777_002)
    assert (await client.post(FORGOT, json={"phone": user.phone})).status_code == 200  # бот выключен
    telegram.bot = FakeBot(fail=True)
    try:
        assert (await client.post(FORGOT, json={"phone": user.phone})).status_code == 200
    finally:
        telegram.bot = None


async def test_forgot_password_limits(client, session, net, fake_bot, monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_enabled", True)
    user = await make_user(session, org=net.a.org, role=UserRole.MASTER, telegram_user_id=777_003)
    for _ in range(4):
        assert (await client.post(FORGOT, json={"phone": user.phone})).status_code == 200
    # на один номер уходит не больше 3 сообщений за окно, ответ при этом тот же
    assert len(fake_bot.sent) == 3
    assert (await client.post(FORGOT, json={"phone": user.phone})).status_code == 200
    blocked = await client.post(FORGOT, json={"phone": user.phone})
    assert blocked.status_code == 429 and "retry-after" in blocked.headers


# ───────────────────────────── суперадмин: пользователи и доступы ─────────────────────────────


async def test_superadmin_lists_accounts_with_filters(client, session, net):
    await _invite(client, user_headers(net.owner), net.a.org, full_name="Ждущий Мастер")
    net.master_b.is_active = False
    await session.commit()

    everything = await client.get(f"{SA}/users", headers=SA_AUTH)
    assert everything.status_code == 200
    body = everything.json()
    assert len(body["users"]) == 6 and len(body["invites"]) == 1
    owner = next(u for u in body["users"] if u["id"] == str(net.owner.id))
    assert owner["company_name"] == "Denso Service" and owner["organization_name"] is None and owner["role"] == "OWNER"
    assert body["invites"][0]["status"] == "pending" and body["invites"][0]["organization_name"] == net.a.org.name
    # секреты наружу не уходят
    assert not {"password_hash", "token_hash", "token_version", "telegram_user_id"} & set(owner) | set(body["invites"][0]) & {"token_hash"}

    async def ids(**params):
        r = await client.get(f"{SA}/users", params=params, headers=SA_AUTH)
        assert r.status_code == 200, r.text
        return {u["id"] for u in r.json()["users"]}, r.json()["invites"]

    assert (await ids(role="OWNER"))[0] == {str(net.owner.id), str(net.x_owner.id)}
    assert (await ids(organization_id=str(net.a.org.id)))[0] == {str(net.mgr_a.id), str(net.master_a.id)}
    assert (await ids(company_id=str(net.other_company.id)))[0] == {str(net.x_owner.id), str(net.x_master.id)}
    inactive, invites = await ids(is_active="false")
    assert inactive == {str(net.master_b.id)} and invites == []
    assert len((await ids(is_active="true"))[0]) == 5
    assert (await ids(q=net.master_a.phone[-6:]))[0] == {str(net.master_a.id)}
    by_name, name_invites = await ids(q="ждущий")
    assert by_name == set() and len(name_invites) == 1
    assert (await client.get(f"{SA}/users", params={"role": "BOSS"}, headers=SA_AUTH)).status_code == 422


async def test_superadmin_list_shows_expired_invites_and_can_reissue_them(client, session, net):
    created = await _invite(client, user_headers(net.owner), net.a.org, full_name="Опоздавший")
    row = await session.get(Invite, uuid.UUID(created["id"]))
    row.expires_at = datetime.now(timezone.utc) - timedelta(hours=1)
    await session.commit()

    listed = (await client.get(f"{SA}/users", headers=SA_AUTH)).json()["invites"]
    assert [i["status"] for i in listed] == ["expired"]
    new = await client.post(f"{SA}/invites/{created['id']}/reissue", headers=SA_AUTH)
    assert new.status_code == 201, new.text
    assert (await client.post("/api/v1/invites/preview", json={"token": tok(new.json()["invite_url"])})).status_code == 200
    listed = (await client.get(f"{SA}/users", headers=SA_AUTH)).json()["invites"]
    assert [i["status"] for i in listed] == ["pending"]


async def test_superadmin_reset_link_works_for_an_owner(client, session, net):
    old_headers = user_headers(net.owner)
    r = await client.post(f"{SA}/users/{net.owner.id}/reset-password-link", headers=SA_AUTH)
    assert r.status_code == 201, r.text
    done = await client.post(f"{AUTH_API}/reset-password", json={"token": tok(r.json()["reset_url"]), "password": NEW_PASSWORD})
    assert done.status_code == 204
    assert (await client.get(ME, headers=old_headers)).status_code == 401
    assert (await client.post(LOGIN, json={"phone": net.owner.phone, "password": NEW_PASSWORD})).status_code == 200

    await client.patch(f"{SA}/users/{net.owner.id}", json={"is_active": False}, headers=SA_AUTH)
    assert (await client.post(f"{SA}/users/{net.owner.id}/reset-password-link", headers=SA_AUTH)).status_code == 409
    assert (await client.post(f"{SA}/users/{uuid.uuid4()}/reset-password-link", headers=SA_AUTH)).status_code == 404


async def test_superadmin_revoke_sessions(client, session, net):
    headers = user_headers(net.owner)
    login_token, _ = await auth_service.issue_user_token(session, net.owner)
    await session.commit()
    assert (await client.get(ME, headers=headers)).status_code == 200

    r = await client.post(f"{SA}/users/{net.owner.id}/revoke-sessions", headers=SA_AUTH)
    assert r.status_code == 204
    assert (await client.get(ME, headers=headers)).status_code == 401
    assert (await client.post(f"{AUTH_API}/verify-magic-link", json={"token": login_token})).status_code == 401
    # пароль прежний: человек просто входит заново; остальных не задело
    assert (await client.post(LOGIN, json={"phone": net.owner.phone, "password": PASSWORD})).status_code == 200
    assert (await client.get(ME, headers=user_headers(net.mgr_a))).status_code == 200
    assert (await client.post(f"{SA}/users/{uuid.uuid4()}/revoke-sessions", headers=SA_AUTH)).status_code == 404


async def test_superadmin_disable_revokes_sessions_for_good(client, session, net):
    headers = user_headers(net.mgr_a)
    await client.patch(f"{SA}/users/{net.mgr_a.id}", json={"is_active": False}, headers=SA_AUTH)
    await client.patch(f"{SA}/users/{net.mgr_a.id}", json={"is_active": True}, headers=SA_AUTH)
    assert (await client.get(ME, headers=headers)).status_code == 401
    assert (await client.post(LOGIN, json={"phone": net.mgr_a.phone, "password": PASSWORD})).status_code == 200


async def test_superadmin_unlinks_telegram(client, session, net):
    user = await make_user(session, org=net.a.org, role=UserRole.MASTER, telegram_user_id=888_001)
    listed = (await client.get(f"{SA}/users", params={"q": user.phone[-7:]}, headers=SA_AUTH)).json()["users"]
    assert listed[0]["telegram_linked"] is True

    assert (await client.delete(f"{SA}/users/{user.id}/telegram", headers=SA_AUTH)).status_code == 204
    await session.refresh(user)
    assert user.telegram_user_id is None
    # освободившийся Telegram-аккаунт можно привязать другому сотруднику; повторный сброс безвреден
    await auth_service.link_telegram(session, net.master_a, 888_001)
    assert (await client.delete(f"{SA}/users/{user.id}/telegram", headers=SA_AUTH)).status_code == 204
    assert (await client.delete(f"{SA}/users/{uuid.uuid4()}/telegram", headers=SA_AUTH)).status_code == 404


async def test_superadmin_deletes_any_user_including_an_owner(client, session, net):
    booking = await make_booking(session, net.a, start=local_dt(TUESDAY, "11:00"))
    headers = user_headers(net.owner)
    owner_id, phone = net.owner.id, net.owner.phone
    await client.post(f"{SA}/users/{owner_id}/reset-invite", headers=SA_AUTH)

    assert (await client.delete(f"{SA}/users/{owner_id}", headers=SA_AUTH)).status_code == 204
    assert await fresh(User, owner_id) is None
    assert await fresh(Booking, booking.id) is not None
    assert (await client.get(ME, headers=headers)).status_code == 401
    assert (await client.post(LOGIN, json={"phone": phone, "password": PASSWORD})).status_code == 401
    assert (await client.delete(f"{SA}/users/{owner_id}", headers=SA_AUTH)).status_code == 404
    # сеть, филиалы и остальные сотрудники на месте
    detail = (await client.get(f"{SA}/companies/{net.company.id}", headers=SA_AUTH)).json()
    assert len(detail["branches"]) == 2 and detail["owner"]["state"] == "none"
    assert (await client.get(ME, headers=user_headers(net.mgr_a))).status_code == 200


@pytest.mark.parametrize(
    "method,path",
    [
        ("GET", "/users"),
        ("POST", "/users/{u}/reset-password-link"),
        ("POST", "/users/{u}/revoke-sessions"),
        ("DELETE", "/users/{u}/telegram"),
        ("DELETE", "/users/{u}"),
    ],
)
async def test_superadmin_user_endpoints_need_the_key(client, session, net, method, path):
    url = SA + path.format(u=net.master_a.id)
    assert (await client.request(method, url)).status_code == 401
    # JWT владельца СТО — не ключ суперадмина
    assert (await client.request(method, url, headers=user_headers(net.owner))).status_code == 401
    assert await fresh(User, net.master_a.id) is not None
