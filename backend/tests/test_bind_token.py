"""Токен привязки Telegram: в БД только SHA-256, срок жизни 7 дней, перевыпуск суперадмином."""

import datetime as dt
import hashlib

import pytest
from aiogram.filters import CommandObject
from pydantic import SecretStr
from sqlalchemy import select

from app.bot import handlers
from app.core.config import get_settings
from app.core.errors import NotFound
from app.models import Organization
from app.services import organization_service
from tests.factories import make_world
from tests.test_groups_and_superadmin import AUTH, GROUP, NEW_ORG, SUPER_KEY, URL, FakeGroupMessage, start
from tests.test_telegram import FakeMessage, make_msg

CHAT = 555_001


@pytest.fixture(autouse=True)
def _reset_fakes():
    FakeMessage.answers, FakeMessage.answer_kwargs = [], []
    FakeMessage.edits = []


@pytest.fixture
def superadmin_on(monkeypatch):
    monkeypatch.setattr(get_settings(), "superadmin_api_key", SecretStr(SUPER_KEY))
    monkeypatch.setattr(get_settings(), "telegram_bot_username", "autoslot_bot")


async def test_only_sha256_is_stored_never_the_plain_token(session):
    w = await make_world(session, chat_id=None)
    await session.refresh(w.org)
    assert w.org.telegram_bind_token_hash == hashlib.sha256(w.bind_token.encode()).hexdigest()
    assert w.bind_token not in (w.org.telegram_bind_token_hash or "")
    assert not hasattr(w.org, "telegram_bind_token")


async def test_ttl_is_seven_days(session):
    w = await make_world(session, chat_id=None)
    await session.refresh(w.org)
    left = w.org.telegram_bind_token_expires_at - dt.datetime.now(dt.UTC)
    assert dt.timedelta(days=6, hours=23) < left <= organization_service.BIND_TOKEN_TTL


async def test_bot_binds_by_hash_and_burns_the_token(session):
    w = await make_world(session, chat_id=None)

    await handlers.cmd_start(make_msg(CHAT), CommandObject(prefix="/", command="start", args=w.bind_token))

    assert "Чат привязан" in FakeMessage.answers[-1]
    await session.refresh(w.org)
    assert w.org.telegram_chat_id == CHAT
    assert w.org.telegram_bind_token_hash is None and w.org.telegram_bind_token_expires_at is None

    await handlers.cmd_start(make_msg(CHAT + 1), CommandObject(prefix="/", command="start", args=w.bind_token))
    assert "недействительна" in FakeMessage.answers[-1]
    await session.refresh(w.org)
    assert w.org.telegram_chat_id == CHAT


async def test_expired_token_is_refused(session):
    w = await make_world(session, chat_id=None)
    w.org.telegram_bind_token_expires_at = dt.datetime.now(dt.UTC) - dt.timedelta(seconds=1)
    await session.commit()

    await handlers.cmd_start(make_msg(CHAT), CommandObject(prefix="/", command="start", args=w.bind_token))

    assert "просрочена" in FakeMessage.answers[-1]
    await session.refresh(w.org)
    assert w.org.telegram_chat_id is None


async def test_token_without_expiry_is_refused(session):
    w = await make_world(session, chat_id=None)
    w.org.telegram_bind_token_expires_at = None
    await session.commit()
    with pytest.raises(NotFound):
        await organization_service.bind_chat(session, w.bind_token, CHAT)


async def test_the_hash_itself_is_not_a_valid_token(session):
    w = await make_world(session, chat_id=None)
    await session.refresh(w.org)
    with pytest.raises(NotFound):
        await organization_service.bind_chat(session, w.org.telegram_bind_token_hash, CHAT)


async def test_token_of_one_org_never_binds_another(session):
    a = await make_world(session, slug="sto-a", chat_id=None)
    b = await make_world(session, slug="sto-b", chat_id=None)
    await handlers.cmd_start(FakeGroupMessage(), start(a.bind_token))
    await session.refresh(a.org)
    await session.refresh(b.org)
    assert a.org.telegram_chat_id == GROUP and b.org.telegram_chat_id is None
    assert b.org.telegram_bind_token_hash is not None


async def test_reissue_endpoint_returns_plain_token_once_and_invalidates_the_old_one(client, superadmin_on, session):
    created = (await client.post(URL, json=NEW_ORG, headers=AUTH)).json()
    old = created["bind_token"]

    r = await client.post(f"{URL}/{created['id']}/bind-token", headers=AUTH)

    assert r.status_code == 200, r.text
    body = r.json()
    assert body["bind_token"] != old
    assert body["bind_url"] == f"https://t.me/autoslot_bot?start={body['bind_token']}"
    assert body["bind_group_url"] == f"https://t.me/autoslot_bot?startgroup={body['bind_token']}"
    expires = dt.datetime.fromisoformat(body["expires_at"])
    assert dt.timedelta(days=6, hours=23) < expires - dt.datetime.now(dt.UTC) <= dt.timedelta(days=7)

    org = await session.scalar(select(Organization).where(Organization.slug == "test-servis"))
    await session.refresh(org)
    assert org.telegram_bind_token_hash == hashlib.sha256(body["bind_token"].encode()).hexdigest()

    # открытый токен нигде больше не светится
    links = await client.get(f"{URL}/test-servis/links", headers=AUTH)
    assert body["bind_token"] not in links.text and links.json()["bind_link_expires_at"] is not None
    assert body["bind_token"] not in (await client.get(URL, headers=AUTH)).text

    # старая ссылка не работает, новая работает
    await handlers.cmd_start(FakeGroupMessage(), start(old))
    await session.refresh(org)
    assert org.telegram_chat_id is None
    await handlers.cmd_start(FakeGroupMessage(), start(body["bind_token"]))
    await session.refresh(org)
    assert org.telegram_chat_id == GROUP


async def test_reissue_for_already_bound_org_allows_rebinding(client, superadmin_on, session):
    w = await make_world(session, chat_id=CHAT)
    r = await client.post(f"{URL}/{w.org.id}/bind-token", headers=AUTH)
    assert r.status_code == 200
    await handlers.cmd_start(FakeGroupMessage(chat_id=-777), start(r.json()["bind_token"]))
    await session.refresh(w.org)
    assert w.org.telegram_chat_id == -777


async def test_reissue_requires_superadmin_and_known_org(client, superadmin_on, session):
    w = await make_world(session, chat_id=None)
    assert (await client.post(f"{URL}/{w.org.id}/bind-token")).status_code == 401
    assert (await client.post(f"{URL}/{w.org.id}/bind-token", headers={"Authorization": "Bearer nope"})).status_code == 401
    missing = await client.post(f"{URL}/00000000-0000-0000-0000-000000000000/bind-token", headers=AUTH)
    assert missing.status_code == 404


async def test_reissue_without_bot_username_returns_token_but_no_urls(client, superadmin_on, session, monkeypatch):
    w = await make_world(session, chat_id=None)
    monkeypatch.setattr(get_settings(), "telegram_bot_username", None)
    body = (await client.post(f"{URL}/{w.org.id}/bind-token", headers=AUTH)).json()
    assert body["bind_token"] and body["bind_url"] is None and body["bind_group_url"] is None
