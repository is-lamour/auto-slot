"""Telegram-группы СТО, международные телефоны в записи, Superadmin API."""

import datetime as dt
from types import SimpleNamespace

import pytest
from aiogram.exceptions import TelegramAPIError
from aiogram.filters import CommandObject
from aiogram.types import Chat, User
from pydantic import SecretStr
from sqlalchemy import func, select

from app.bot import handlers
from app.bot.callbacks import BookingCb
from app.core.config import get_settings
from app.models import AdminLoginToken, BookingStatus, Organization, ScheduleRule, WorkBay
from app.models.organization import hash_bind_token
from app.services import booking_service
from app.services.organization_service import issue_bind_token
from app.services.telegram_service import render_booking_message
from tests.factories import booking_payload, local_dt, make_booking, make_world, next_weekday
from tests.test_admin_auth import VERIFY
from tests.test_telegram import FakeCallback, FakeMessage

GROUP = -1001234567890
OWNER = 777_001  # id пользователя = id его личного чата
DAY = next_weekday(3)
SUPER_KEY = "k" * 40
UTC = dt.timezone.utc


@pytest.fixture(autouse=True)
def _reset_fakes():
    FakeMessage.answers, FakeMessage.answer_kwargs = [], []
    FakeMessage.edits, FakeCallback.toasts = [], []


class FakeBotApi:
    """bot.get_chat_member: статус участника группы или сбой Telegram."""

    def __init__(self, status: str = "administrator", fail: bool = False) -> None:
        self.status, self.fail = status, fail

    async def get_chat_member(self, chat_id, user_id):
        if self.fail:
            raise TelegramAPIError(method=None, message="boom")
        return SimpleNamespace(status=self.status)


class FakeGroupMessage:
    """Сообщение в группе: нужны chat, from_user, sender_chat, bot и answer()."""

    def __init__(
        self,
        user_id: int | None = OWNER,
        *,
        chat_id: int = GROUP,
        chat_type: str = "supergroup",
        bot: FakeBotApi | None = None,
        sender_chat=None,
        migrate_to: int | None = None,
    ) -> None:
        self.chat = SimpleNamespace(id=chat_id, type=chat_type)
        self.from_user = SimpleNamespace(id=user_id) if user_id is not None else None
        self.sender_chat = sender_chat
        self.bot = bot or FakeBotApi()
        self.migrate_to_chat_id = migrate_to
        self.answers: list[dict] = []

    async def answer(self, text: str, **kwargs) -> None:
        self.answers.append({"text": text, **kwargs})


def start(token: str | None) -> CommandObject:
    return CommandObject(prefix="/", command="start", args=token)


async def fresh(session, org):
    await session.refresh(org)
    return org


# ───────────────────────────── привязка группы ─────────────────────────────


async def test_group_is_bound_by_group_admin_and_owner_is_remembered(session):
    w = await make_world(session, chat_id=None)
    old_token = w.bind_token
    msg = FakeGroupMessage()

    await handlers.cmd_start(msg, start(old_token))

    org = await fresh(session, w.org)
    assert org.telegram_chat_id == GROUP and org.owner_telegram_id == OWNER
    assert org.telegram_bind_token_hash is None  # токен погашен
    text = msg.answers[-1]["text"]
    assert "Группа привязана" in text and "любой участник" in text and "/login" in text
    assert msg.answers[-1].get("reply_markup") is None  # в группе нет reply-клавиатуры


@pytest.mark.parametrize("status", ["member", "restricted", "left", "kicked"])
async def test_group_binding_refused_for_non_admin(session, status):
    w = await make_world(session, chat_id=None)
    msg = FakeGroupMessage(bot=FakeBotApi(status))

    await handlers.cmd_start(msg, start(w.bind_token))

    org = await fresh(session, w.org)
    assert org.telegram_chat_id is None and org.owner_telegram_id is None
    assert "только её администратор" in msg.answers[-1]["text"]


async def test_group_binding_refused_for_anonymous_admin_and_when_rights_check_fails(session):
    w = await make_world(session, chat_id=None)
    token = w.bind_token

    anon = FakeGroupMessage(sender_chat=SimpleNamespace(id=GROUP))
    await handlers.cmd_start(anon, start(token))
    assert "анонимный администратор" in anon.answers[-1]["text"]

    broken = FakeGroupMessage(bot=FakeBotApi(fail=True))
    await handlers.cmd_start(broken, start(token))
    assert "Не удалось проверить" in broken.answers[-1]["text"]

    org = await fresh(session, w.org)
    assert org.telegram_chat_id is None and org.telegram_bind_token_hash == hash_bind_token(token)  # токен не сожжён


async def test_basic_group_chat_type_is_supported(session):
    w = await make_world(session, chat_id=None)
    msg = FakeGroupMessage(chat_type="group", chat_id=-4242)
    await handlers.cmd_start(msg, start(w.bind_token))
    assert (await fresh(session, w.org)).telegram_chat_id == -4242


async def test_private_binding_does_not_set_owner_and_clears_previous_one(session):
    w = await make_world(session, chat_id=None)
    await handlers.cmd_start(FakeGroupMessage(), start(w.bind_token))
    assert (await fresh(session, w.org)).owner_telegram_id == OWNER

    # владелец перепривязывает СТО на личный чат — отдельный владелец больше не нужен
    from tests.test_telegram import make_msg

    new_token = issue_bind_token(await fresh(session, w.org))
    await session.commit()
    await handlers.cmd_start(make_msg(OWNER), start(new_token))
    org = await fresh(session, w.org)
    assert org.telegram_chat_id == OWNER and org.owner_telegram_id is None


async def test_one_user_is_owner_of_one_org_only(session):
    a = await make_world(session, slug="sto-a", chat_id=None)
    b = await make_world(session, slug="sto-b", chat_id=None)
    await handlers.cmd_start(FakeGroupMessage(chat_id=-1001), start(a.bind_token))
    await handlers.cmd_start(FakeGroupMessage(chat_id=-1002), start(b.bind_token))

    assert (await fresh(session, a.org)).owner_telegram_id is None
    assert (await fresh(session, b.org)).owner_telegram_id == OWNER
    assert (await fresh(session, a.org)).telegram_chat_id == -1001  # сама группа первого СТО осталась


# ───────────────────────────── /login ─────────────────────────────


async def test_login_in_group_never_issues_a_link(session):
    w = await make_world(session, chat_id=GROUP, owner_telegram_id=OWNER)
    msg = FakeGroupMessage()

    await handlers.cmd_login(msg)

    text = msg.answers[0]["text"]
    assert "только в личном чате" in text and "владельцу" in text
    assert "token=" not in text and "/admin/auth" not in text
    assert await session.scalar(select(func.count()).select_from(AdminLoginToken)) == 0


async def test_owner_logs_in_from_private_chat_when_org_is_bound_to_group(session, client):
    from tests.test_admin_auth import FakeMessage as PrivateMessage

    w = await make_world(session, chat_id=GROUP, owner_telegram_id=OWNER)
    msg = PrivateMessage(OWNER)

    await handlers.cmd_login(msg)

    text = msg.answers[0]["text"]
    assert w.org.name in text and "/admin/auth?token=" in text
    token = text.split("token=")[1].split("<")[0]
    r = await client.post(VERIFY, json={"token": token})
    assert r.status_code == 200  # привязана группа, но сессия выдаётся


async def test_stranger_in_private_chat_gets_no_login_for_group_org(session):
    from tests.test_admin_auth import FakeMessage as PrivateMessage

    await make_world(session, chat_id=GROUP, owner_telegram_id=OWNER)
    msg = PrivateMessage(OWNER + 1)
    await handlers.cmd_login(msg)
    assert "не привязан" in msg.answers[0]["text"]
    assert await session.scalar(select(func.count()).select_from(AdminLoginToken)) == 0


# ───────────────────────────── кнопки в группе и подпись ─────────────────────────────


def group_cb(user: User, action: str, booking_id, chat_id: int = GROUP):
    message = FakeMessage(
        message_id=1, date=dt.datetime.now(UTC), chat=Chat(id=chat_id, type="supergroup", title="g")
    )
    cb = FakeCallback(id="1", from_user=user, chat_instance="x", message=message)
    return cb, BookingCb(action=action, id=booking_id)


async def test_any_group_member_can_confirm_and_card_shows_who(session):
    w = await make_world(session, chat_id=GROUP, owner_telegram_id=OWNER)
    b = await make_booking(session, w, start=local_dt(DAY, "10:00"))

    master = User(id=42, is_bot=False, first_name="Иван", last_name="<Мастер>")
    cb, data = group_cb(master, "c", b.id)
    await handlers.on_booking_action(cb, data)

    await session.refresh(b)
    assert b.status == BookingStatus.CONFIRMED and b.status_actor == "Иван <Мастер>"
    text, _ = FakeMessage.edits[-1]
    assert "✅ Подтвердил Иван &lt;Мастер&gt;" in text  # имя экранировано


async def test_rejection_is_signed_and_foreign_group_is_still_denied(session):
    w = await make_world(session, chat_id=GROUP)
    b = await make_booking(session, w, start=local_dt(DAY, "10:00"))

    stranger_cb, data = group_cb(User(id=1, is_bot=False, first_name="Чужой"), "r", b.id, chat_id=-1009)
    await handlers.on_booking_action(stranger_cb, data)
    await session.refresh(b)
    assert b.status == BookingStatus.PENDING and FakeCallback.toasts[-1] == ("Нет доступа к этой записи", True)

    cb, data = group_cb(User(id=2, is_bot=False, first_name="Алия"), "r", b.id)
    await handlers.on_booking_action(cb, data)
    assert "❌ Отклонил Алия" in FakeMessage.edits[-1][0]


async def test_status_change_outside_the_bot_clears_the_signature(session):
    w = await make_world(session, chat_id=GROUP)
    b = await make_booking(session, w, start=local_dt(DAY, "10:00"))

    await booking_service.transition_booking(
        session, b.id, BookingStatus.CONFIRMED, actor_chat_id=GROUP, actor_name="Иван"
    )
    assert "Подтвердил Иван" in render_booking_message(await booking_service.get_booking(session, b.id))

    # завершили из админки: чужое «Подтвердил Иван» не должно остаться на «Выполнена»
    done = await booking_service.transition_booking(
        session, b.id, BookingStatus.COMPLETED, organization_id=w.org.id
    )
    assert done.status_actor is None
    text = render_booking_message(done)
    assert "🏁 Выполнена" in text and "Иван" not in text


async def test_unsigned_card_keeps_plain_status_line(session):
    w = await make_world(session, chat_id=GROUP)
    b = await make_booking(session, w, start=local_dt(DAY, "10:00"), status=BookingStatus.CONFIRMED)
    assert "✅ Подтверждена" in render_booking_message(b)


# ───────────────────────────── миграция группы в supergroup ─────────────────────────────


async def test_group_to_supergroup_migration_moves_the_binding(session):
    w = await make_world(session, chat_id=-555, owner_telegram_id=OWNER)
    new_id = -1005550000000

    await handlers.on_group_migrated(FakeGroupMessage(chat_id=-555, chat_type="group", migrate_to=new_id))

    org = await fresh(session, w.org)
    assert org.telegram_chat_id == new_id and org.owner_telegram_id == OWNER


async def test_migration_of_unknown_chat_is_ignored(session):
    w = await make_world(session, chat_id=-555)
    await handlers.on_group_migrated(FakeGroupMessage(chat_id=-999, migrate_to=-1000))
    assert (await fresh(session, w.org)).telegram_chat_id == -555


def test_migration_handler_is_registered_for_service_messages():
    names = {h.callback.__name__ for h in handlers.router.message.handlers}
    assert "on_group_migrated" in names


# ───────────────────────────── международные телефоны в записи ─────────────────────────────


@pytest.mark.parametrize(
    "raw, stored, shown",
    [
        ("+996 555 123 456", "+996555123456", "+996 555 123 456"),
        ("+998 90 123 45 67", "+998901234567", "+998 90 123 45 67"),
        ("+90 532 123 45 67", "+905321234567", "+905321234567"),
    ],
)
async def test_booking_accepts_international_phone(client, session, fake_bot, raw, stored, shown):
    w = await make_world(session, chat_id=GROUP)
    payload = booking_payload(w, DAY, "10:00", client_phone=raw)

    r = await client.post("/api/v1/public/test-sto/book", json=payload)

    assert r.status_code == 201, r.text
    assert f"({shown})" in fake_bot.sent[0]["text"]
    assert f"https://wa.me/{stored.lstrip('+')}" in fake_bot.sent[0]["text"]


async def test_booking_rejects_broken_international_phone(client, session):
    w = await make_world(session)
    for bad in ("+996 555 123", "+998 90 123 45 678", "+7 701 123", "+1234"):
        r = await client.post("/api/v1/public/test-sto/book", json=booking_payload(w, DAY, "10:00", client_phone=bad))
        assert r.status_code == 422, bad


async def test_foreign_plate_is_kept_as_typed(client, session):
    w = await make_world(session)
    r = await client.post(
        "/api/v1/public/test-sto/book", json=booking_payload(w, DAY, "10:00", car_plate="ab 1234-cd")
    )
    assert r.status_code == 201 and r.json()["car_plate"] == "AB1234-CD"


# ───────────────────────────── Superadmin API ─────────────────────────────

URL = "/api/v1/superadmin/organizations"
NEW_ORG = {
    "name": "  Тест  Сервис ",
    "slug": "Test-Servis",
    "phone": "8 701 555 44 33",
    "address": "Алматы, ул. Абая, 1",
    "city": "Алматы",
}
AUTH = {"Authorization": f"Bearer {SUPER_KEY}"}


@pytest.fixture
def superadmin_on(monkeypatch):
    monkeypatch.setattr(get_settings(), "superadmin_api_key", SecretStr(SUPER_KEY))
    monkeypatch.setattr(get_settings(), "telegram_bot_username", "autoslot_bot")


async def test_superadmin_is_404_when_key_not_configured(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "superadmin_api_key", None)
    monkeypatch.setattr(get_settings(), "admin_base_url", "https://autoslot.kz")  # не localhost: dev-ключа нет
    for headers in ({}, AUTH):
        r = await client.post(URL, json=NEW_ORG, headers=headers)
        assert r.status_code == 404


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer nope"}, {"Authorization": "Bearer " + "k" * 39}])
async def test_superadmin_rejects_missing_or_wrong_key(client, superadmin_on, session, headers):
    r = await client.post(URL, json=NEW_ORG, headers=headers)
    assert r.status_code == 401
    assert await session.scalar(select(func.count()).select_from(Organization)) == 0


async def test_superadmin_creates_org_with_defaults_and_bind_links(client, superadmin_on, session):
    r = await client.post(URL, json=NEW_ORG, headers=AUTH)

    assert r.status_code == 201, r.text
    body = r.json()
    org = await session.scalar(select(Organization).where(Organization.slug == "test-servis"))
    assert body["slug"] == "test-servis" and body["name"] == "Тест Сервис" and body["id"] == str(org.id)
    assert org.phone == "+77015554433" and org.telegram_chat_id is None
    assert org.telegram_bind_token_hash == hash_bind_token(body["bind_token"])  # в БД только хэш
    assert body["bind_url"] == f"https://t.me/autoslot_bot?start={body['bind_token']}"
    assert body["bind_group_url"] == f"https://t.me/autoslot_bot?startgroup={body['bind_token']}"
    assert org.telegram_bind_token_expires_at is not None
    assert dt.timedelta(days=6, hours=23) < org.telegram_bind_token_expires_at - dt.datetime.now(dt.UTC) <= dt.timedelta(days=7)
    assert body["booking_url"].endswith("/b/test-servis")

    bays = (await session.scalars(select(WorkBay).where(WorkBay.organization_id == org.id))).all()
    assert [(b.name, b.is_active) for b in bays] == [("Пост 1", True)]
    rules = (await session.scalars(select(ScheduleRule).where(ScheduleRule.organization_id == org.id))).all()
    working = {r.day_of_week: (r.start_time, r.end_time) for r in rules if not r.is_day_off}
    assert sorted(working) == [0, 1, 2, 3, 4, 5]
    assert set(working.values()) == {(dt.time(9), dt.time(18))}
    assert [r.day_of_week for r in rules if r.is_day_off] == [6]


async def test_superadmin_new_org_is_public_and_bindable(client, superadmin_on, session):
    body = (await client.post(URL, json=NEW_ORG, headers=AUTH)).json()

    page = await client.get("/api/v1/public/test-servis")
    assert page.status_code == 200 and page.json()["services"] == []  # услуг нет: прайс заводит владелец

    msg = FakeGroupMessage()
    await handlers.cmd_start(msg, start(body["bind_token"]))
    org = await session.scalar(select(Organization).where(Organization.slug == "test-servis"))
    await session.refresh(org)
    assert org.telegram_chat_id == GROUP and org.owner_telegram_id == OWNER


async def test_superadmin_links_are_null_without_bot_username(client, superadmin_on, monkeypatch):
    monkeypatch.setattr(get_settings(), "telegram_bot_username", None)
    body = (await client.post(URL, json=NEW_ORG, headers=AUTH)).json()
    assert body["bind_url"] is None and body["bind_group_url"] is None and body["bind_token"]


async def test_superadmin_duplicate_slug_is_409(client, superadmin_on, session):
    assert (await client.post(URL, json=NEW_ORG, headers=AUTH)).status_code == 201
    again = await client.post(URL, json={**NEW_ORG, "slug": "TEST-servis"}, headers=AUTH)
    assert again.status_code == 409 and again.json()["code"] == "conflict"
    assert await session.scalar(select(func.count()).select_from(Organization)) == 1


@pytest.mark.parametrize(
    "patch",
    [
        {"slug": "ab"},
        {"slug": "has space"},
        {"slug": "-lead"},
        {"slug": "double--dash"},
        {"slug": "кириллица"},
        {"name": " "},
        {"phone": "123"},
        {"address": ""},
        {"city": "A"},
        {"unknown": 1},
    ],
)
async def test_superadmin_validates_input(client, superadmin_on, session, patch):
    r = await client.post(URL, json={**NEW_ORG, **patch}, headers=AUTH)
    assert r.status_code == 422
    assert await session.scalar(select(func.count()).select_from(Organization)) == 0


async def test_superadmin_accepts_international_phone(client, superadmin_on):
    r = await client.post(URL, json={**NEW_ORG, "phone": "+996 555 123 456"}, headers=AUTH)
    assert r.status_code == 201


def test_superadmin_key_must_be_long_enough():
    from app.core.config import Settings

    with pytest.raises(ValueError):
        Settings(superadmin_api_key="short")
    assert Settings(superadmin_api_key="x" * 32).superadmin_api_key is not None


# ─────────────── Superadmin: ссылка входа в админку СТО (техподдержка) ───────────────

LOGIN_URL = "/api/v1/superadmin/organizations/test-sto/login-link"


async def test_login_link_requires_superadmin_key(client, superadmin_on, session):
    await make_world(session, chat_id=GROUP)
    await session.commit()
    for headers in ({}, {"Authorization": "Bearer nope"}):
        assert (await client.post(LOGIN_URL, headers=headers)).status_code == 401


async def test_login_link_is_404_when_key_not_configured(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "superadmin_api_key", None)
    monkeypatch.setattr(get_settings(), "admin_base_url", "https://autoslot.kz")
    assert (await client.post(LOGIN_URL, headers=AUTH)).status_code == 404


async def test_login_link_gives_working_one_time_link(client, superadmin_on, session):
    w = await make_world(session, chat_id=GROUP)
    await session.commit()

    r = await client.post(LOGIN_URL, headers=AUTH)

    assert r.status_code == 200, r.text
    body = r.json()
    assert "/admin/auth?token=" in body["login_url"] and body["expires_in_minutes"] > 0
    token = body["login_url"].split("token=")[1]
    ok = await client.post(VERIFY, json={"token": token})
    assert ok.status_code == 200
    me = await client.get(
        "/api/v1/admin/auth/me", headers={"Authorization": f"Bearer {ok.json()['access_token']}"}
    )
    assert me.json()["id"] == str(w.org.id)
    assert (await client.post(VERIFY, json={"token": token})).status_code == 401  # одноразовая


async def test_login_link_revokes_previous_live_link(client, superadmin_on, session):
    await make_world(session, chat_id=GROUP)
    await session.commit()
    first = (await client.post(LOGIN_URL, headers=AUTH)).json()["login_url"].split("token=")[1]
    second = (await client.post(LOGIN_URL, headers=AUTH)).json()["login_url"].split("token=")[1]
    assert (await client.post(VERIFY, json={"token": first})).status_code == 401
    assert (await client.post(VERIFY, json={"token": second})).status_code == 200


async def test_login_link_slug_is_case_insensitive(client, superadmin_on, session):
    await make_world(session, chat_id=GROUP)
    await session.commit()
    r = await client.post(LOGIN_URL.replace("test-sto", "TEST-STO"), headers=AUTH)
    assert r.status_code == 200


async def test_login_link_unknown_org_is_404(client, superadmin_on):
    assert (await client.post(LOGIN_URL, headers=AUTH)).status_code == 404


async def test_login_link_for_unbound_org_is_409_and_issues_no_token(client, superadmin_on, session):
    await make_world(session, chat_id=None)
    await session.commit()
    r = await client.post(LOGIN_URL, headers=AUTH)
    assert r.status_code == 409 and r.json()["code"] == "conflict"
    assert await session.scalar(select(func.count()).select_from(AdminLoginToken)) == 0


# ─────────────── Superadmin: список СТО, ссылки, dev-ключ ───────────────

LIST_URL = "/api/v1/superadmin/organizations"


async def test_list_requires_key_and_is_404_when_disabled(client, superadmin_on, monkeypatch):
    assert (await client.get(LIST_URL)).status_code == 401
    assert (await client.get(LIST_URL, headers={"Authorization": "Bearer nope"})).status_code == 401
    monkeypatch.setattr(get_settings(), "superadmin_api_key", None)
    monkeypatch.setattr(get_settings(), "admin_base_url", "https://autoslot.kz")
    assert (await client.get(LIST_URL, headers=AUTH)).status_code == 404


async def test_list_is_empty_without_orgs(client, superadmin_on):
    r = await client.get(LIST_URL, headers=AUTH)
    assert r.status_code == 200 and r.json() == []


async def test_list_shows_orgs_newest_first_with_telegram_status_and_no_tokens(client, superadmin_on, session):
    await make_world(session, slug="old-sto", chat_id=GROUP)
    await session.commit()
    created = await client.post(URL, json=NEW_ORG, headers=AUTH)
    assert created.status_code == 201

    r = await client.get(LIST_URL, headers=AUTH)

    assert r.status_code == 200
    rows = r.json()
    assert [row["slug"] for row in rows] == ["test-servis", "old-sto"]
    new, old = rows
    assert new["name"] == "Тест Сервис" and new["phone"] == "+77015554433" and new["city"] == "Алматы"
    assert new["telegram_linked"] is False and old["telegram_linked"] is True
    assert new["is_active"] is True and new["address"] == "Алматы, ул. Абая, 1" and new["timezone"] == "Asia/Almaty"
    assert set(new) == {
        "id", "name", "slug", "phone", "address", "city", "timezone", "is_active", "telegram_linked", "created_at",
        "company_id", "company_name",
    }
    assert new["company_id"] is None and new["company_name"] is None  # одиночное СТО
    assert created.json()["bind_token"] not in r.text


async def test_links_endpoint_returns_bind_links_and_status(client, superadmin_on, session):
    created = (await client.post(URL, json=NEW_ORG, headers=AUTH)).json()

    r = await client.get(f"{URL}/TEST-servis/links", headers=AUTH)

    assert r.status_code == 200, r.text
    body = r.json()
    assert body["telegram_linked"] is False and body["slug"] == "test-servis"
    assert body["booking_url"] == created["booking_url"]
    # токен в БД только хэшем: GET ссылки привязки не восстанавливает, лишь сообщает срок действующей
    assert body["bind_url"] is None and body["bind_group_url"] is None
    assert body["bind_link_expires_at"] is not None
    assert created["bind_token"] not in r.text


async def test_links_for_bound_org_have_no_active_bind_link(client, superadmin_on, session):
    created = (await client.post(URL, json=NEW_ORG, headers=AUTH)).json()
    await handlers.cmd_start(FakeGroupMessage(), start(created["bind_token"]))  # привязка гасит токен

    body = (await client.get(f"{URL}/test-servis/links", headers=AUTH)).json()

    assert body["telegram_linked"] is True
    assert body["bind_link_expires_at"] is None  # старая ссылка уже не действует


async def test_links_unknown_org_404_and_needs_key(client, superadmin_on):
    assert (await client.get(f"{URL}/nope-sto/links", headers=AUTH)).status_code == 404
    assert (await client.get(f"{URL}/nope-sto/links")).status_code == 401


async def test_links_have_no_bind_urls_but_booking_url_without_bot_username(client, superadmin_on, monkeypatch):
    await client.post(URL, json=NEW_ORG, headers=AUTH)
    monkeypatch.setattr(get_settings(), "telegram_bot_username", None)
    body = (await client.get(f"{URL}/test-servis/links", headers=AUTH)).json()
    assert body["bind_url"] is None and body["bind_group_url"] is None and body["booking_url"]


DEV_KEY = "dev-superadmin-secret-key-123456"


def test_dev_key_is_long_enough_for_the_validator():
    from app.core.config import DEV_SUPERADMIN_KEY, Settings

    assert DEV_SUPERADMIN_KEY == DEV_KEY and len(DEV_KEY) >= 32
    assert Settings(superadmin_api_key=DEV_KEY).superadmin_api_key is not None


@pytest.mark.parametrize("base", ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost"])
def test_dev_key_applies_in_dev_on_localhost_with_explicit_flag(base):
    from app.core.config import Settings

    s = Settings(
        app_env="dev", admin_base_url=base, superadmin_api_key=None, allow_dev_superadmin=True, _env_file=None
    )
    assert s.effective_superadmin_key.get_secret_value() == DEV_KEY


def test_dev_key_is_off_by_default(monkeypatch):
    # Значения по умолчанию (dev + localhost) совпадают с «ничего не настроили»: без флага ключа нет
    from app.core.config import Settings

    for name in ("ALLOW_DEV_SUPERADMIN", "SUPERADMIN_API_KEY", "APP_ENV", "ADMIN_BASE_URL"):
        monkeypatch.delenv(name, raising=False)
    s = Settings(_env_file=None)
    assert s.app_env == "dev" and s.allow_dev_superadmin is False
    assert s.effective_superadmin_key is None


def test_dev_key_flag_is_read_from_env(monkeypatch):
    from app.core.config import Settings

    monkeypatch.delenv("SUPERADMIN_API_KEY", raising=False)
    monkeypatch.setenv("ALLOW_DEV_SUPERADMIN", "true")
    s = Settings(app_env="dev", admin_base_url="http://localhost:5173", _env_file=None)
    assert s.effective_superadmin_key.get_secret_value() == DEV_KEY


@pytest.mark.parametrize(
    "env, base",
    [
        ("dev", "https://autoslot.kz"),
        ("dev", "http://localhost.evil.com"),
        ("dev", "http://192.168.1.5:5173"),
        ("prod", "http://localhost:5173"),
    ],
)
def test_dev_key_is_off_for_public_hosts_and_prod(env, base):
    from app.core.config import Settings

    # Флаг включён: в prod и на публичном адресе он всё равно ничего не открывает
    s = Settings(
        app_env=env, admin_base_url=base, superadmin_api_key=None, allow_dev_superadmin=True,
        jwt_secret="j" * 40, _env_file=None,
    )
    assert s.effective_superadmin_key is None


def test_explicit_key_beats_dev_key():
    from app.core.config import Settings

    s = Settings(app_env="dev", admin_base_url="http://localhost:5173", superadmin_api_key="x" * 40, _env_file=None)
    assert s.effective_superadmin_key.get_secret_value() == "x" * 40


async def test_dev_key_works_over_http_in_dev_on_localhost(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "superadmin_api_key", None)
    monkeypatch.setattr(get_settings(), "app_env", "dev")
    monkeypatch.setattr(get_settings(), "admin_base_url", "http://localhost:5173")
    monkeypatch.setattr(get_settings(), "allow_dev_superadmin", False)
    # без явного флага API выключено, даже в dev на localhost
    assert (await client.get(LIST_URL, headers={"Authorization": f"Bearer {DEV_KEY}"})).status_code == 404

    monkeypatch.setattr(get_settings(), "allow_dev_superadmin", True)
    ok = await client.get(LIST_URL, headers={"Authorization": f"Bearer {DEV_KEY}"})
    assert ok.status_code == 200
    assert (await client.get(LIST_URL, headers={"Authorization": "Bearer wrong"})).status_code == 401

    monkeypatch.setattr(get_settings(), "admin_base_url", "https://autoslot.kz")
    assert (await client.get(LIST_URL, headers={"Authorization": f"Bearer {DEV_KEY}"})).status_code == 404
