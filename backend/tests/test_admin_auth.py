import asyncio
import datetime as dt
from types import SimpleNamespace

import jwt
import pytest
from sqlalchemy import select

from app.bot import handlers
from app.core import security
from app.models import AdminLoginToken
from app.services import auth_service
from tests.factories import make_world

CHAT = 555_001
VERIFY = "/api/v1/admin/auth/verify-magic-link"
UTC = dt.timezone.utc


class FakeMessage:
    """Минимальная подмена aiogram.Message: хватает chat.id/type и answer()."""

    def __init__(self, chat_id: int, chat_type: str = "private") -> None:
        self.chat = SimpleNamespace(id=chat_id, type=chat_type)
        self.answers: list[dict] = []

    async def answer(self, text: str, **kwargs) -> None:
        self.answers.append({"text": text, **kwargs})


async def _login_link(session, world) -> str:
    token, _ = await auth_service.issue_magic_token(session, world.org)
    await session.commit()
    return token


async def auth_headers(client, session, world) -> dict[str, str]:
    token = await _login_link(session, world)
    r = await client.post(VERIFY, json={"token": token})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


# ───────────────────────────── /login в боте ─────────────────────────────


async def test_login_command_sends_working_one_time_link(session, client):
    w = await make_world(session, chat_id=CHAT)
    msg = FakeMessage(CHAT)
    await handlers.cmd_login(msg)

    text = msg.answers[0]["text"]
    assert "/admin/auth?token=" in text and w.org.name in text
    token = text.split("token=")[1].split("<")[0]

    first = await client.post(VERIFY, json={"token": token})
    assert first.status_code == 200
    assert first.json()["token_type"] == "bearer" and first.json()["expires_in"] > 0
    # повторное использование той же ссылки — отказ
    second = await client.post(VERIFY, json={"token": token})
    assert second.status_code == 401 and second.json()["code"] == "unauthorized"


async def test_start_login_deep_link_sends_the_login_link(session, client):
    # кнопка «Открыть Telegram-бота» на /admin/login ведёт на t.me/<бот>?start=login
    from aiogram.filters import CommandObject

    w = await make_world(session, chat_id=CHAT)
    bind_hash = w.org.telegram_bind_token_hash
    msg = FakeMessage(CHAT)
    await handlers.cmd_start(msg, CommandObject(prefix="/", command="start", args="login"))

    text = msg.answers[0]["text"]
    assert "/admin/auth?token=" in text and "⚠️" not in text
    token = text.split("token=")[1].split("<")[0]
    r = await client.post(VERIFY, json={"token": token})
    assert r.status_code == 200 and r.json()["expires_in"] == 30 * 24 * 3600  # сессия мастера — 30 дней

    await session.refresh(w.org)
    assert w.org.telegram_bind_token_hash == bind_hash and w.org.telegram_chat_id == CHAT  # привязка не тронута

    # непривязанный чат и группа получают те же ответы, что и на /login
    stranger = FakeMessage(999_001)
    await handlers.cmd_start(stranger, CommandObject(prefix="/", command="start", args="login"))
    assert "не привязан" in stranger.answers[0]["text"]
    group = FakeMessage(CHAT, chat_type="group")
    await handlers.cmd_start(group, CommandObject(prefix="/", command="start", args="login"))
    assert "только в личном чате" in group.answers[0]["text"] and "token=" not in group.answers[0]["text"]


async def test_login_localhost_sends_copyable_code_without_inline_button(session, monkeypatch):
    from aiogram.types import ReplyKeyboardMarkup

    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "admin_base_url", "http://localhost:5173")
    await make_world(session, chat_id=CHAT)
    msg = FakeMessage(CHAT)
    await handlers.cmd_login(msg)

    assert len(msg.answers) == 1
    first = msg.answers[0]
    assert "<code>http://localhost:5173/admin/auth?token=" in first["text"]
    assert "protect_content" not in first
    # inline-кнопку с localhost Telegram не принимает — вместо неё постоянная клавиатура
    assert isinstance(first["reply_markup"], ReplyKeyboardMarkup)
    labels = [b.text for row in first["reply_markup"].keyboard for b in row]
    assert labels == [handlers.BTN_LOGIN, handlers.BTN_SCHEDULE]


async def test_login_public_https_adds_inline_button_and_keyboard(session, monkeypatch):
    from aiogram.types import InlineKeyboardMarkup, ReplyKeyboardMarkup

    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "admin_base_url", "https://autoslot.example.kz")
    await make_world(session, chat_id=CHAT)
    msg = FakeMessage(CHAT)
    await handlers.cmd_login(msg)

    link, extra = msg.answers
    markup = link["reply_markup"]
    assert isinstance(markup, InlineKeyboardMarkup)
    button = markup.inline_keyboard[0][0]
    assert button.text == "Войти в админку"
    assert button.url.startswith("https://autoslot.example.kz/admin/auth?token=")
    assert f"<code>{button.url}</code>" in link["text"]
    assert isinstance(extra["reply_markup"], ReplyKeyboardMarkup)


@pytest.mark.parametrize(
    "url,expected",
    [
        ("https://autoslot.example.kz", True),
        ("https://8.8.8.8/x", True),
        ("http://autoslot.example.kz", False),
        ("https://localhost:5173", False),
        ("https://127.0.0.1", False),
        ("https://192.168.1.5", False),
        ("https://nas.local", False),
        ("", False),
    ],
)
def test_is_public_https(url, expected):
    assert handlers._is_public_https(url) is expected


async def test_login_in_group_has_no_keyboard(session):
    await make_world(session, chat_id=CHAT)
    group = FakeMessage(CHAT, chat_type="supergroup")
    await handlers.cmd_login(group)
    assert group.answers[0].get("reply_markup") is None


async def test_login_refused_for_unlinked_chat_and_groups(session):
    await make_world(session, chat_id=CHAT)

    stranger = FakeMessage(999)
    await handlers.cmd_login(stranger)
    assert "не привязан" in stranger.answers[0]["text"]

    group = FakeMessage(CHAT, chat_type="supergroup")
    await handlers.cmd_login(group)
    assert "личном чате" in group.answers[0]["text"]
    assert (await session.scalars(select(AdminLoginToken))).all() == []


async def test_new_login_invalidates_previous_link(session, client):
    w = await make_world(session, chat_id=CHAT)
    old = await _login_link(session, w)
    new = await _login_link(session, w)

    assert (await client.post(VERIFY, json={"token": old})).status_code == 401
    assert (await client.post(VERIFY, json={"token": new})).status_code == 200


# ───────────────────────────── токен ─────────────────────────────


async def test_token_is_stored_hashed(session):
    w = await make_world(session, chat_id=CHAT)
    token = await _login_link(session, w)
    row = (await session.scalars(select(AdminLoginToken))).one()
    assert row.token_hash == security.hash_token(token) and token not in row.token_hash


async def test_expired_token_rejected(session, client):
    w = await make_world(session, chat_id=CHAT)
    past = dt.datetime.now(UTC) - dt.timedelta(minutes=30)
    token, _ = await auth_service.issue_magic_token(session, w.org, now=past)
    await session.commit()
    r = await client.post(VERIFY, json={"token": token})
    assert r.status_code == 401


async def test_unknown_and_malformed_token_rejected(client):
    assert (await client.post(VERIFY, json={"token": "x" * 43})).status_code == 401
    assert (await client.post(VERIFY, json={"token": "short"})).status_code == 422


async def test_token_dead_after_chat_unlinked(session, client):
    w = await make_world(session, chat_id=CHAT)
    token = await _login_link(session, w)
    w.org.telegram_chat_id = None
    await session.commit()
    assert (await client.post(VERIFY, json={"token": token})).status_code == 401


async def test_parallel_verification_succeeds_exactly_once(session, client):
    w = await make_world(session, chat_id=CHAT)
    token = await _login_link(session, w)
    results = await asyncio.gather(*[client.post(VERIFY, json={"token": token}) for _ in range(8)])
    assert sorted(r.status_code for r in results).count(200) == 1
    assert all(r.status_code in (200, 401) for r in results)


# ───────────────────────────── JWT / get_current_admin ─────────────────────────────


async def test_me_returns_own_organization(session, client):
    w = await make_world(session, chat_id=CHAT)
    r = await client.get("/api/v1/admin/auth/me", headers=await auth_headers(client, session, w))
    assert r.status_code == 200
    assert r.json()["slug"] == "test-sto" and r.json()["timezone"] == "Asia/Almaty"


@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"Authorization": "Bearer garbage"},
        {"Authorization": "Basic abc"},
    ],
)
async def test_admin_routes_require_valid_token(client, headers):
    r = await client.get("/api/v1/admin/bookings", params={"from_date": "2030-01-01", "to_date": "2030-01-02"},
                         headers=headers)
    assert r.status_code == 401


async def test_expired_and_foreign_signed_tokens_rejected(session, client):
    w = await make_world(session, chat_id=CHAT)
    url = "/api/v1/admin/auth/me"
    now = dt.datetime.now(UTC)

    expired, _ = security.create_access_token(w.org.id, now=now - dt.timedelta(days=31))  # сессия живёт 30 дней
    assert (await client.get(url, headers={"Authorization": f"Bearer {expired}"})).status_code == 401

    forged = jwt.encode(
        {"sub": str(w.org.id), "aud": security.AUDIENCE, "exp": now + dt.timedelta(hours=1)},
        "not-the-server-secret-not-the-server-secret",
        algorithm="HS256",
    )
    assert (await client.get(url, headers={"Authorization": f"Bearer {forged}"})).status_code == 401

    # alg=none не принимается
    unsigned = jwt.encode(
        {"sub": str(w.org.id), "aud": security.AUDIENCE, "exp": now + dt.timedelta(hours=1)}, None, algorithm="none"
    )
    assert (await client.get(url, headers={"Authorization": f"Bearer {unsigned}"})).status_code == 401


async def test_session_dies_when_chat_unlinked(session, client):
    w = await make_world(session, chat_id=CHAT)
    headers = await auth_headers(client, session, w)
    w.org.telegram_chat_id = None
    await session.commit()
    assert (await client.get("/api/v1/admin/auth/me", headers=headers)).status_code == 401
