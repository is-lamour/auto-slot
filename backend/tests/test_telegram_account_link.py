"""Привязка Telegram к сотруднику (/admin/profile) и вход через бота: владелец сети входит со всеми филиалами."""

import datetime as dt
from types import SimpleNamespace

import pytest
from aiogram.filters import CommandObject
from sqlalchemy import select

from app.bot import handlers
from app.core.config import get_settings
from app.models import AdminLoginToken, UserRole
from app.services import auth_service
from tests.factories import PASSWORD, make_company, make_user, make_world, user_headers
from tests.test_admin_auth import VERIFY

LINK = "/api/v1/admin/auth/telegram-link"
ME = "/api/v1/admin/auth/me"
TG_OWNER = 880_001
TG_STAFF = 880_002


class Msg:
    """Подмена aiogram.Message: личный чат (chat.id == id пользователя) или группа."""

    def __init__(self, user_id: int, chat_type: str = "private", chat_id: int | None = None) -> None:
        self.chat = SimpleNamespace(id=chat_id if chat_id is not None else user_id, type=chat_type)
        self.from_user = SimpleNamespace(id=user_id, full_name="Telegram User")
        self.sender_chat = None
        self.answers: list[dict] = []

    async def answer(self, text: str, **kwargs) -> None:
        self.answers.append({"text": text, **kwargs})

    @property
    def text(self) -> str:
        return " ".join(a["text"] for a in self.answers)


def start(payload: str) -> CommandObject:
    return CommandObject(prefix="/", command="start", args=payload)


@pytest.fixture(autouse=True)
def bot_username(monkeypatch):
    monkeypatch.setattr(get_settings(), "telegram_bot_username", "autoslot_bot")


@pytest.fixture
async def net(session):
    class N:
        pass

    n = N()
    n.company = await make_company(session)
    n.a = await make_world(session, slug="denso-a", company_id=n.company.id, chat_id=900_001)
    n.b = await make_world(session, slug="denso-b", company_id=n.company.id, chat_id=900_002)
    n.owner = await make_user(session, company=n.company, role=UserRole.OWNER, full_name="Нурлан")
    return n


def link_token(url: str) -> str:
    assert url.startswith("https://t.me/autoslot_bot?start=ulink_")
    return url.split("ulink_")[1]


def login_token(msg: Msg) -> str:
    return msg.text.split("token=")[1].split("<")[0]


# ───────────────────────────── ссылка привязки ─────────────────────────────


async def test_link_requires_a_user_session(client, session, net):
    assert (await client.post(LINK)).status_code == 401
    from tests.test_admin_auth import auth_headers

    legacy = await auth_headers(client, session, net.a)
    r = await client.post(LINK, headers=legacy)
    assert r.status_code == 409  # сессия по ссылке из Telegram без сотрудника: привязывать некого


async def test_link_needs_bot_username(client, session, net, monkeypatch):
    monkeypatch.setattr(get_settings(), "telegram_bot_username", None)
    assert (await client.post(LINK, headers=user_headers(net.owner))).status_code == 409


async def test_link_is_short_lived_hashed_and_replaces_the_previous_one(client, session, net):
    first = (await client.post(LINK, headers=user_headers(net.owner))).json()
    second = (await client.post(LINK, headers=user_headers(net.owner))).json()

    assert first["expires_in_minutes"] == 15 and link_token(first["url"]) != link_token(second["url"])
    rows = (await session.scalars(select(AdminLoginToken).where(AdminLoginToken.purpose == "telegram_link"))).all()
    assert len(rows) == 1 and link_token(second["url"]) not in rows[0].token_hash  # живая ссылка одна, в БД хэш

    old = Msg(TG_OWNER)
    await handlers.cmd_start(old, start("ulink_" + link_token(first["url"])))
    assert "недействительна" in old.text
    ok = Msg(TG_OWNER)
    await handlers.cmd_start(ok, start("ulink_" + link_token(second["url"])))
    assert "Telegram привязан" in ok.text and "Нурлан" in ok.text


# ───────────────────────────── привязка в боте ─────────────────────────────


async def link_via_bot(client, user, tg_id) -> Msg:
    url = (await client.post(LINK, headers=user_headers(user))).json()["url"]
    msg = Msg(tg_id)
    await handlers.cmd_start(msg, start("ulink_" + link_token(url)))
    return msg


async def test_bot_links_the_account_and_me_reports_it(client, session, net):
    msg = await link_via_bot(client, net.owner, TG_OWNER)

    assert "Telegram привязан" in msg.text
    await session.refresh(net.owner)
    assert net.owner.telegram_user_id == TG_OWNER
    assert (await client.get(ME, headers=user_headers(net.owner))).json()["telegram_linked"] is True


async def test_link_token_is_single_use(client, session, net):
    url = (await client.post(LINK, headers=user_headers(net.owner))).json()["url"]
    first, second = Msg(TG_OWNER), Msg(TG_STAFF)
    await handlers.cmd_start(first, start("ulink_" + link_token(url)))
    await handlers.cmd_start(second, start("ulink_" + link_token(url)))
    assert "привязан" in first.text and "недействительна" in second.text
    await session.refresh(net.owner)
    assert net.owner.telegram_user_id == TG_OWNER


async def test_expired_link_token_is_rejected(client, session, net):
    past = dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=1)
    token, _ = await auth_service.issue_user_token(session, net.owner, purpose="telegram_link", now=past)
    await session.commit()
    msg = Msg(TG_OWNER)
    await handlers.cmd_start(msg, start("ulink_" + token))
    assert "недействительна" in msg.text
    await session.refresh(net.owner)
    assert net.owner.telegram_user_id is None


async def test_link_only_in_private_chat(client, session, net):
    url = (await client.post(LINK, headers=user_headers(net.owner))).json()["url"]
    group = Msg(TG_OWNER, chat_type="supergroup", chat_id=-1001)
    await handlers.cmd_start(group, start("ulink_" + link_token(url)))
    assert "личном чате" in group.text
    await session.refresh(net.owner)
    assert net.owner.telegram_user_id is None


async def test_telegram_account_cannot_be_shared_between_users(client, session, net):
    staff = await make_user(session, org=net.a.org, role=UserRole.MASTER)
    await link_via_bot(client, net.owner, TG_OWNER)

    msg = await link_via_bot(client, staff, TG_OWNER)

    assert "уже привязан к другому" in msg.text
    await session.refresh(staff)
    assert staff.telegram_user_id is None


async def test_unlink(client, session, net):
    await link_via_bot(client, net.owner, TG_OWNER)
    r = await client.delete(LINK, headers=user_headers(net.owner))
    assert r.status_code == 204
    await session.refresh(net.owner)
    assert net.owner.telegram_user_id is None
    assert (await client.delete(LINK)).status_code == 401


async def test_dismissed_user_cannot_link(client, session, net):
    url = (await client.post(LINK, headers=user_headers(net.owner))).json()["url"]
    net.owner.is_active = False
    await session.commit()
    msg = Msg(TG_OWNER)
    await handlers.cmd_start(msg, start("ulink_" + link_token(url)))
    assert "недействительна" in msg.text


# ───────────────────────────── /login: владелец сети ─────────────────────────────


async def test_linked_network_owner_gets_a_company_wide_login_link(client, session, net):
    await link_via_bot(client, net.owner, TG_OWNER)
    # личный чат владельца не привязан ни к одному СТО — раньше это был «чат не привязан»
    msg = Msg(TG_OWNER)
    await handlers.cmd_login(msg)

    assert "/admin/auth?token=" in msg.text and "Нурлан" in msg.text and "не привязан" not in msg.text
    ok = await client.post(VERIFY, json={"token": login_token(msg)})
    assert ok.status_code == 200 and ok.json()["session"] == "persistent" and ok.json()["impersonated"] is False
    me = (await client.get(ME, headers={"Authorization": f"Bearer {ok.json()['access_token']}"})).json()
    assert me["role"] == "OWNER" and me["company"]["name"] == "Denso Service"
    assert {b["slug"] for b in me["branches"]} == {"denso-a", "denso-b"}  # все филиалы сети, а не один
    assert (await client.post(VERIFY, json={"token": login_token(msg)})).status_code == 401  # одноразовая


async def test_deeplink_start_login_also_uses_the_linked_account(client, session, net):
    await link_via_bot(client, net.owner, TG_OWNER)
    msg = Msg(TG_OWNER)
    await handlers.cmd_start(msg, start("login"))
    me = await client.post(VERIFY, json={"token": login_token(msg)})
    assert me.status_code == 200


async def test_linked_staff_gets_own_permissions_not_station_owner_rights(client, session, net):
    master = await make_user(session, org=net.a.org, role=UserRole.MASTER, permissions=["bookings:read"], title="Диагност")
    await link_via_bot(client, master, TG_STAFF)
    # даже если его личный чат привязан к СТО как чат владельца, входит он как сам, с урезанными правами
    msg = Msg(TG_STAFF)
    await handlers.cmd_login(msg)
    ok = await client.post(VERIFY, json={"token": login_token(msg)})
    headers = {"Authorization": f"Bearer {ok.json()['access_token']}"}
    me = (await client.get(ME, headers=headers)).json()
    assert me["permissions"] == ["bookings:read"] and me["user"]["title"] == "Диагност" and me["id"] == str(net.a.org.id)
    assert (await client.get("/api/v1/admin/schedule", headers=headers)).status_code == 403


async def test_login_of_dismissed_linked_user_is_refused_without_a_token(client, session, net):
    await link_via_bot(client, net.owner, TG_OWNER)
    net.owner.is_active = False
    await session.commit()
    msg = Msg(TG_OWNER)
    await handlers.cmd_login(msg)
    assert "отключён" in msg.text and "token=" not in msg.text
    assert (await session.scalars(select(AdminLoginToken).where(AdminLoginToken.purpose == "login"))).all() == []


async def test_group_chat_never_gets_a_link_even_for_linked_user(client, session, net):
    await link_via_bot(client, net.owner, TG_OWNER)
    group = Msg(TG_OWNER, chat_type="supergroup", chat_id=-1002)
    await handlers.cmd_login(group)
    assert "личном чате" in group.text and "token=" not in group.text


# ───────────────────────────── без привязки всё как раньше ─────────────────────────────


async def test_unlinked_owner_of_standalone_station_keeps_old_flow_without_hint(client, session):
    w = await make_world(session, chat_id=555_001)
    msg = Msg(555_001)
    await handlers.cmd_login(msg)
    assert "/admin/auth?token=" in msg.text and w.org.name in msg.text and "Владелец сети?" not in msg.text
    ok = await client.post(VERIFY, json={"token": login_token(msg)})
    me = (await client.get(ME, headers={"Authorization": f"Bearer {ok.json()['access_token']}"})).json()
    assert me["user"] is None and me["role"] == "OWNER" and me["company"] is None


async def test_unlinked_branch_chat_gets_branch_link_and_a_hint_to_link_telegram(client, session, net):
    msg = Msg(900_001)  # личный чат, привязанный к филиалу (как раньше)
    await handlers.cmd_login(msg)
    assert "/admin/auth?token=" in msg.text and "Владелец сети?" in msg.text and "Привязать Telegram" in msg.text
    ok = await client.post(VERIFY, json={"token": login_token(msg)})
    me = (await client.get(ME, headers={"Authorization": f"Bearer {ok.json()['access_token']}"})).json()
    assert me["user"] is None and [b["slug"] for b in me["branches"]] == ["denso-a"]  # один филиал, права не расширены


async def test_stranger_without_link_or_chat_is_not_linked(client, session, net):
    msg = Msg(123_456)
    await handlers.cmd_login(msg)
    assert "не привязан" in msg.text and "token=" not in msg.text


async def test_password_login_still_works_for_linked_owner(client, session, net):
    await link_via_bot(client, net.owner, TG_OWNER)
    r = await client.post("/api/v1/admin/auth/login", json={"phone": net.owner.phone, "password": PASSWORD})
    assert r.status_code == 200 and r.json()["session"] == "persistent"
    await session.refresh(net.owner)
    assert net.owner.telegram_user_id == TG_OWNER
