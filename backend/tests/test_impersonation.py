"""Вход суперадмина как владелец/СТО (режим поддержки), предпросмотр ссылки, статус владельца, повторная ссылка
приглашения, перевыпуск и сброс доступа."""

import datetime as dt

import jwt
import pytest
from pydantic import SecretStr
from sqlalchemy import func, select

from app.core import security
from app.core.config import get_settings
from app.models import AdminLoginToken, Invite, User, UserRole
from app.services import auth_service
from tests.factories import PASSWORD, make_company, make_user, make_world, user_headers
from tests.test_admin_auth import VERIFY, auth_headers

SUPER_KEY = "k" * 40
AUTH = {"Authorization": f"Bearer {SUPER_KEY}"}
API = "/api/v1/superadmin"
PREVIEW = "/api/v1/admin/auth/preview-magic-link"
ME = "/api/v1/admin/auth/me"
LOGIN = "/api/v1/admin/auth/login"
ACCEPT = "/api/v1/invites/accept"
INVITE_PREVIEW = "/api/v1/invites/preview"


@pytest.fixture(autouse=True)
def superadmin_on(monkeypatch):
    monkeypatch.setattr(get_settings(), "superadmin_api_key", SecretStr(SUPER_KEY))
    monkeypatch.setattr(get_settings(), "jwt_secret", SecretStr("j" * 40))


def tok(url: str) -> str:
    return url.split("token=")[1]


@pytest.fixture
async def net(session):
    class N:
        pass

    n = N()
    n.company = await make_company(session, name="Denso Service", slug="denso")
    n.a = await make_world(session, slug="denso-a", company_id=n.company.id)
    n.b = await make_world(session, slug="denso-b", company_id=n.company.id)
    n.owner = await make_user(session, company=n.company, role=UserRole.OWNER, full_name="Нурлан Сериков", phone="+77023334455")
    return n


def login_as_owner(company, **body):
    return f"{API}/companies/{company.id}/login-as-owner"


# ───────────────────────────── вход как владелец сети ─────────────────────────────


async def test_login_as_owner_gives_one_time_tab_session_with_all_branches(client, session, net):
    r = await client.post(login_as_owner(net.company), headers=AUTH)

    assert r.status_code == 200, r.text
    url = r.json()["login_url"]
    assert "/admin/auth?token=" in url and r.json()["expires_in_minutes"] > 0

    ok = await client.post(VERIFY, json={"token": tok(url)})
    assert ok.status_code == 200, ok.text
    body = ok.json()
    assert body["session"] == "tab" and body["impersonated"] is True
    assert body["expires_in"] == get_settings().impersonation_session_hours * 3600 == 4 * 3600
    claims = jwt.decode(body["access_token"], options={"verify_signature": False}, audience=security.AUDIENCE)
    assert claims["imp"] is True and claims["sub"] == str(net.owner.id) and claims["role"] == "OWNER"

    headers = {"Authorization": f"Bearer {body['access_token']}"}
    me = (await client.get(ME, headers=headers)).json()
    assert me["impersonated"] is True and me["role"] == "OWNER" and me["company"]["name"] == "Denso Service"
    assert {b["slug"] for b in me["branches"]} == {"denso-a", "denso-b"}
    # со всеми правами владельца и переключением филиалов
    switched = await client.get(ME, headers={**headers, "X-Organization-Id": str(net.b.org.id)})
    assert switched.json()["id"] == str(net.b.org.id)

    # ссылка одноразовая
    assert (await client.post(VERIFY, json={"token": tok(url)})).status_code == 401


async def test_login_as_owner_does_not_touch_the_owners_own_session_or_bot_link(client, session, net):
    """Вход поддержки — отдельная цель токена: живая ссылка владельца и его пароль продолжают работать."""
    own_token, _ = await auth_service.issue_user_token(session, net.owner)  # как /login в боте
    await session.commit()
    await client.post(login_as_owner(net.company), headers=AUTH)

    assert (await client.post(VERIFY, json={"token": own_token})).json()["session"] == "persistent"
    assert (await client.post(LOGIN, json={"phone": net.owner.phone, "password": PASSWORD})).json()["session"] == "persistent"


async def test_login_as_owner_second_request_revokes_the_previous_support_link(client, session, net):
    first = tok((await client.post(login_as_owner(net.company), headers=AUTH)).json()["login_url"])
    second = tok((await client.post(login_as_owner(net.company), headers=AUTH)).json()["login_url"])
    assert (await client.post(VERIFY, json={"token": first})).status_code == 401
    assert (await client.post(VERIFY, json={"token": second})).status_code == 200


async def test_support_session_dies_when_owner_is_disabled(client, session, net):
    url = (await client.post(login_as_owner(net.company), headers=AUTH)).json()["login_url"]
    jwt_ = (await client.post(VERIFY, json={"token": tok(url)})).json()["access_token"]
    headers = {"Authorization": f"Bearer {jwt_}"}
    assert (await client.get(ME, headers=headers)).status_code == 200

    off = await client.patch(f"{API}/users/{net.owner.id}", json={"is_active": False}, headers=AUTH)

    assert off.status_code == 200
    assert (await client.get(ME, headers=headers)).status_code == 401


async def test_disabled_owner_cannot_be_entered_and_company_without_owner_is_409(client, session, net):
    net.owner.is_active = False
    await session.commit()
    r = await client.post(login_as_owner(net.company), headers=AUTH)
    assert r.status_code == 409 and "владельц" in r.json()["detail"]
    assert await session.scalar(select(func.count()).select_from(AdminLoginToken)) == 0

    empty = await make_company(session, name="Пустая", slug="empty")
    assert (await client.post(login_as_owner(empty), headers=AUTH)).status_code == 409


async def test_login_as_owner_needs_an_active_branch(client, session, net):
    for b in (net.a, net.b):
        b.org.is_active = False
    await session.commit()
    r = await client.post(login_as_owner(net.company), headers=AUTH)
    assert r.status_code == 409 and "филиал" in r.json()["detail"]


async def test_login_as_owner_can_pick_a_specific_owner_and_unknown_company_is_404(client, session, net):
    second = await make_user(session, org=net.a.org, role=UserRole.OWNER, full_name="Владелец точки")
    r = await client.post(login_as_owner(net.company), json={"user_id": str(second.id)}, headers=AUTH)
    assert r.status_code == 200
    jwt_ = (await client.post(VERIFY, json={"token": tok(r.json()["login_url"])})).json()["access_token"]
    me = (await client.get(ME, headers={"Authorization": f"Bearer {jwt_}"})).json()
    assert me["user"]["id"] == str(second.id) and [b["slug"] for b in me["branches"]] == ["denso-a"]

    import uuid

    assert (await client.post(f"{API}/companies/{uuid.uuid4()}/login-as-owner", headers=AUTH)).status_code == 404
    bad = await client.post(login_as_owner(net.company), json={"user_id": str(uuid.uuid4())}, headers=AUTH)
    assert bad.status_code == 409


async def test_login_as_owner_requires_superadmin(client, session, net):
    assert (await client.post(login_as_owner(net.company))).status_code == 401
    assert (await client.post(login_as_owner(net.company), headers=user_headers(net.owner))).status_code in (401, 404)


async def test_telegram_link_is_not_available_in_support_session(client, session, net, monkeypatch):
    monkeypatch.setattr(get_settings(), "telegram_bot_username", "autoslot_bot")
    url = (await client.post(login_as_owner(net.company), headers=AUTH)).json()["login_url"]
    jwt_ = (await client.post(VERIFY, json={"token": tok(url)})).json()["access_token"]
    r = await client.post("/api/v1/admin/auth/telegram-link", headers={"Authorization": f"Bearer {jwt_}"})
    assert r.status_code == 409


# ───────────────────────────── вход в СТО из суперадминки ─────────────────────────────


async def test_station_support_link_is_a_short_tab_session(client, session):
    w = await make_world(session)
    own = await auth_headers(client, session, w)  # токен СТО из бота
    r = await client.post(f"{API}/organizations/{w.org.slug}/login-link", headers=AUTH)
    ok = await client.post(VERIFY, json={"token": tok(r.json()["login_url"])})

    assert ok.status_code == 200
    assert ok.json()["session"] == "tab" and ok.json()["impersonated"] is True
    assert ok.json()["expires_in"] == 4 * 3600
    assert (await client.get(ME, headers=own)).json()["impersonated"] is False  # обычная сессия не тронута
    me = await client.get(ME, headers={"Authorization": f"Bearer {ok.json()['access_token']}"})
    assert me.json()["impersonated"] is True


async def test_station_support_link_does_not_revoke_the_bot_link(client, session):
    w = await make_world(session)
    bot_token, _ = await auth_service.issue_magic_token(session, w.org)  # /login в боте
    await session.commit()
    await client.post(f"{API}/organizations/{w.org.slug}/login-link", headers=AUTH)
    ok = await client.post(VERIFY, json={"token": bot_token})
    assert ok.status_code == 200 and ok.json()["session"] == "persistent" and ok.json()["expires_in"] == 30 * 24 * 3600


# ───────────────────────────── предпросмотр ссылки входа ─────────────────────────────


async def test_preview_names_target_without_consuming(client, session, net):
    own, _ = await auth_service.issue_user_token(session, net.owner)
    await session.commit()
    support = tok((await client.post(login_as_owner(net.company), headers=AUTH)).json()["login_url"])

    mine = await client.post(PREVIEW, json={"token": own})
    assert mine.status_code == 200
    assert mine.json() == {
        "kind": "user", "name": "Нурлан Сериков", "detail": "Denso Service · OWNER",
        "session": "persistent", "impersonated": False,
    }
    sup = await client.post(PREVIEW, json={"token": support})
    assert sup.json()["session"] == "tab" and sup.json()["impersonated"] is True
    # предпросмотр не расходует: ссылки по-прежнему работают
    assert (await client.post(PREVIEW, json={"token": own})).status_code == 200
    assert (await client.post(VERIFY, json={"token": own})).status_code == 200
    assert (await client.post(VERIFY, json={"token": support})).status_code == 200


async def test_preview_of_station_link_and_invalid_tokens(client, session):
    w = await make_world(session)
    token, _ = await auth_service.issue_magic_token(session, w.org)
    await session.commit()
    r = await client.post(PREVIEW, json={"token": token})
    assert r.json()["kind"] == "organization" and r.json()["name"] == w.org.name and r.json()["detail"] is None
    assert (await client.post(PREVIEW, json={"token": "x" * 43})).status_code == 401
    assert (await client.post(PREVIEW, json={"token": "short"})).status_code == 422
    await client.post(VERIFY, json={"token": token})
    assert (await client.post(PREVIEW, json={"token": token})).status_code == 401  # использованная


async def test_telegram_link_token_never_works_as_a_login_link(client, session, net):
    token, _ = await auth_service.issue_user_token(session, net.owner, purpose=auth_service.PURPOSE_TELEGRAM_LINK)
    await session.commit()
    assert (await client.post(VERIFY, json={"token": token})).status_code == 401
    assert (await client.post(PREVIEW, json={"token": token})).status_code == 401


async def test_expired_user_login_token_is_rejected(client, session, net):
    past = dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=1)
    token, _ = await auth_service.issue_user_token(session, net.owner, now=past)
    await session.commit()
    assert (await client.post(VERIFY, json={"token": token})).status_code == 401


# ───────────────────────────── статус владельца в списке сетей ─────────────────────────────


async def owner_of(client, company):
    rows = (await client.get(f"{API}/companies", headers=AUTH)).json()
    return next(r for r in rows if r["id"] == str(company.id))["owner"]


async def test_owner_status_none_pending_active_disabled(client, session):
    company = await make_company(session, name="Сеть", slug="net")
    await make_world(session, company_id=company.id)
    assert await owner_of(client, company) == {"state": "none", "user_id": None, "name": None, "phone": None, "invite_id": None}

    invite = (await client.post(f"{API}/invites", json={"company_id": str(company.id)}, headers=AUTH)).json()
    pending = await owner_of(client, company)
    assert pending["state"] == "pending" and pending["invite_id"] == invite["id"]

    reg = await client.post(
        ACCEPT, json={"token": tok(invite["invite_url"]), "full_name": "Нурлан", "phone": "+7 702 333 44 55", "password": PASSWORD}
    )
    assert reg.status_code == 201
    active = await owner_of(client, company)
    assert active["state"] == "active" and active["name"] == "Нурлан" and active["phone"] == "+77023334455"

    user_id = active["user_id"]
    await client.patch(f"{API}/users/{user_id}", json={"is_active": False}, headers=AUTH)
    assert (await owner_of(client, company))["state"] == "disabled"


async def test_branch_level_owner_does_not_count_as_network_owner(client, session):
    company = await make_company(session, name="Сеть", slug="net")
    w = await make_world(session, company_id=company.id)
    await make_user(session, org=w.org, role=UserRole.OWNER)  # владелец одной точки
    assert (await owner_of(client, company))["state"] == "none"


async def test_company_detail_and_patch_carry_owner_status(client, session, net):
    detail = (await client.get(f"{API}/companies/{net.company.id}", headers=AUTH)).json()
    assert detail["owner"]["state"] == "active" and detail["owner"]["name"] == "Нурлан Сериков"
    patched = await client.patch(f"{API}/companies/{net.company.id}", json={"name": "Denso 2"}, headers=AUTH)
    assert patched.json()["owner"]["state"] == "active"


# ───────────────────────────── повторная ссылка и перевыпуск ─────────────────────────────


async def test_invite_link_can_be_shown_again_and_matches_the_original(client, session):
    company = await make_company(session)
    created = (await client.post(f"{API}/invites", json={"company_id": str(company.id)}, headers=AUTH)).json()

    again = await client.get(f"{API}/invites/{created['id']}/link", headers=AUTH)

    assert again.status_code == 200
    assert again.json()["invite_url"] == created["invite_url"]
    assert (await client.post(INVITE_PREVIEW, json={"token": tok(again.json()["invite_url"])})).status_code == 200
    # в БД по-прежнему только хэш
    row = await session.scalar(select(Invite))
    assert tok(created["invite_url"]) not in (row.token_hash or "")
    assert security.hash_token(tok(created["invite_url"])) == row.token_hash


async def test_invite_link_requires_the_same_secret_and_a_live_invite(client, session, monkeypatch):
    company = await make_company(session)
    created = (await client.post(f"{API}/invites", json={"company_id": str(company.id)}, headers=AUTH)).json()

    monkeypatch.setattr(get_settings(), "jwt_secret", SecretStr("другой-секрет-" + "z" * 30))
    assert (await client.get(f"{API}/invites/{created['id']}/link", headers=AUTH)).status_code == 409
    monkeypatch.setattr(get_settings(), "jwt_secret", SecretStr("j" * 40))

    # приглашение владельца теперь тоже с пересчитываемым токеном (раздел 29): ссылку можно показать повторно
    w = await make_world(session)
    owner = await make_user(session, org=w.org, role=UserRole.OWNER)
    team = (
        await client.post(
            "/api/v1/admin/team/invites",
            json={"role": "MASTER", "organization_id": str(w.org.id)},
            headers=user_headers(owner),
        )
    ).json()
    again = await client.get(f"{API}/invites/{team['id']}/link", headers=AUTH)
    assert again.status_code == 200 and again.json()["invite_url"] == team["invite_url"]

    # использованное и неизвестное — 404
    await client.post(ACCEPT, json={"token": tok(created["invite_url"]), "full_name": "Нурлан", "phone": "+7 702 333 44 55", "password": PASSWORD})
    assert (await client.get(f"{API}/invites/{created['id']}/link", headers=AUTH)).status_code == 404


async def test_invite_link_endpoints_require_superadmin(client, session):
    company = await make_company(session)
    created = (await client.post(f"{API}/invites", json={"company_id": str(company.id)}, headers=AUTH)).json()
    assert (await client.get(f"{API}/invites/{created['id']}/link")).status_code == 401
    assert (await client.post(f"{API}/invites/{created['id']}/reissue")).status_code == 401


async def test_reissue_revokes_old_link_and_issues_a_working_new_one(client, session):
    company = await make_company(session)
    old = (
        await client.post(
            f"{API}/invites", json={"company_id": str(company.id), "phone": "+7 702 333 44 55", "full_name": "Нурлан"}, headers=AUTH
        )
    ).json()

    new = await client.post(f"{API}/invites/{old['id']}/reissue", headers=AUTH)

    assert new.status_code == 201, new.text
    assert new.json()["id"] != old["id"] and new.json()["invite_url"] != old["invite_url"]
    assert (await client.post(INVITE_PREVIEW, json={"token": tok(old["invite_url"])})).status_code == 404
    preview = await client.post(INVITE_PREVIEW, json={"token": tok(new.json()["invite_url"])})
    assert preview.status_code == 200 and preview.json()["phone"] == "+77023334455" and preview.json()["full_name"] == "Нурлан"
    assert await session.scalar(select(func.count()).select_from(Invite)) == 1
    # новую ссылку тоже можно показать повторно
    again = await client.get(f"{API}/invites/{new.json()['id']}/link", headers=AUTH)
    assert again.json()["invite_url"] == new.json()["invite_url"]


async def test_reissue_unknown_or_used_invite_is_404(client, session):
    import uuid

    assert (await client.post(f"{API}/invites/{uuid.uuid4()}/reissue", headers=AUTH)).status_code == 404


# ───────────────────────────── сброс доступа существующему владельцу ─────────────────────────────


async def test_reset_invite_lets_existing_owner_set_a_new_password(client, session, net):
    r = await client.post(f"{API}/users/{net.owner.id}/reset-invite", headers=AUTH)
    assert r.status_code == 201, r.text
    token = tok(r.json()["invite_url"])

    preview = (await client.post(INVITE_PREVIEW, json={"token": token})).json()
    assert preview["reset"] is True and preview["full_name"] == "Нурлан Сериков" and preview["phone"] == "+77023334455"

    # имя и телефон из формы игнорируются: меняется только пароль
    done = await client.post(ACCEPT, json={"token": token, "full_name": "Хакер", "phone": "+7 702 999 99 99", "password": "new-password-77"})
    assert done.status_code == 201, done.text
    me = (await client.get(ME, headers={"Authorization": f"Bearer {done.json()['access_token']}"})).json()
    assert me["user"]["id"] == str(net.owner.id) and me["role"] == "OWNER" and me["company"]["name"] == "Denso Service"

    assert await session.scalar(select(func.count()).select_from(User)) == 1  # нового пользователя нет
    await session.refresh(net.owner)
    assert net.owner.full_name == "Нурлан Сериков" and net.owner.phone == "+77023334455"
    assert (await client.post(LOGIN, json={"phone": net.owner.phone, "password": PASSWORD})).status_code == 401
    assert (await client.post(LOGIN, json={"phone": net.owner.phone, "password": "new-password-77"})).status_code == 200
    # одноразовая
    assert (await client.post(ACCEPT, json={"token": token, "password": "another-pass-1"})).status_code == 404


async def test_reset_invite_needs_only_a_password(client, session, net):
    token = tok((await client.post(f"{API}/users/{net.owner.id}/reset-invite", headers=AUTH)).json()["invite_url"])
    ok = await client.post(ACCEPT, json={"token": token, "password": "new-password-77"})
    assert ok.status_code == 201
    weak = tok((await client.post(f"{API}/users/{net.owner.id}/reset-invite", headers=AUTH)).json()["invite_url"])
    assert (await client.post(ACCEPT, json={"token": weak, "password": "short"})).status_code == 422


async def test_new_reset_invite_replaces_the_previous_one(client, session, net):
    first = tok((await client.post(f"{API}/users/{net.owner.id}/reset-invite", headers=AUTH)).json()["invite_url"])
    second = tok((await client.post(f"{API}/users/{net.owner.id}/reset-invite", headers=AUTH)).json()["invite_url"])
    assert (await client.post(INVITE_PREVIEW, json={"token": first})).status_code == 404
    assert (await client.post(INVITE_PREVIEW, json={"token": second})).status_code == 200


async def test_reset_invite_for_disabled_or_unknown_user_is_rejected(client, session, net):
    import uuid

    net.owner.is_active = False
    await session.commit()
    assert (await client.post(f"{API}/users/{net.owner.id}/reset-invite", headers=AUTH)).status_code == 409
    assert (await client.post(f"{API}/users/{uuid.uuid4()}/reset-invite", headers=AUTH)).status_code == 404


async def test_reset_invite_does_not_count_as_pending_owner_invite(client, session, net):
    await client.post(f"{API}/users/{net.owner.id}/reset-invite", headers=AUTH)
    assert (await owner_of(client, net.company))["state"] == "active"
    detail = (await client.get(f"{API}/companies/{net.company.id}", headers=AUTH)).json()
    assert [i["reset"] for i in detail["invites"]] == [True]


async def test_user_disabled_after_reset_invite_issued_cannot_use_it(client, session, net):
    token = tok((await client.post(f"{API}/users/{net.owner.id}/reset-invite", headers=AUTH)).json()["invite_url"])
    net.owner.is_active = False
    await session.commit()
    assert (await client.post(ACCEPT, json={"token": token, "password": "new-password-77"})).status_code == 404
