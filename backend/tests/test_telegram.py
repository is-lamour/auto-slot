import datetime as dt
import uuid
from urllib.parse import parse_qs, urlsplit

import pytest
from aiogram.filters import CommandObject
from aiogram.types import CallbackQuery, Chat, Message, User
from sqlalchemy import select

from app.bot import handlers
from app.bot.callbacks import BookingCb, ScheduleCb
from app.core.errors import Forbidden, InvalidTransition
from app.models import Booking, BookingStatus, Organization
from app.services import booking_service
from app.services.telegram_service import (
    TelegramService,
    booking_keyboard,
    format_when,
    render_booking_message,
    render_today,
    telegram,
    whatsapp_url,
)
from tests.conftest import FakeBot
from tests.factories import ALMATY, booking_payload, local_dt, make_booking, make_world, next_weekday

CHAT = 555_001
DAY = next_weekday(3)
UTC = dt.timezone.utc
# Среда, 12:00 в Алматы: таймер pending идёт только в рабочие часы, поэтому «сейчас» в тестах закреплено
WORK_NOW = dt.datetime(2030, 1, 16, 12, 0, tzinfo=ALMATY)


# ───────────────────────────── рендер ─────────────────────────────


def test_format_when_today_tomorrow_later():
    now = dt.datetime(2030, 1, 15, 3, 0, tzinfo=UTC)  # 08:00 в Алматы
    s = dt.datetime(2030, 1, 15, 10, 30, tzinfo=ALMATY)
    e = s + dt.timedelta(minutes=30)
    assert format_when(s, e, ALMATY, now) == "Сегодня, 10:30 - 11:00"
    assert format_when(s + dt.timedelta(days=1), e + dt.timedelta(days=1), ALMATY, now).startswith("Завтра, 10:30")
    assert format_when(s + dt.timedelta(days=3), e + dt.timedelta(days=3), ALMATY, now).startswith("18.01 (Пт), 10:30")


async def test_render_message_matches_brief_and_escapes_html(session):
    w = await make_world(session, chat_id=CHAT)
    start = dt.datetime.now(ALMATY).replace(hour=15, minute=30, second=0, microsecond=0)
    b = await make_booking(
        session, w, start=start, client_name="<b>Болат</b> & Ко", car_plate="123ABC02", comment="<script>x</script>"
    )
    text = render_booking_message(b, now=start)
    assert "🔔 <b>Новая запись на СТО: Nomad Auto!</b>" in text
    assert "Услуга: Замена масла (30 мин)" in text
    assert "Время: Сегодня, 15:30 - 16:00" in text
    assert "Авто: Toyota Camry 70, 2021, 123ABC02" in text
    assert "(+7 701 123 45 67)" in text
    assert "https://wa.me/77011234567" in text
    assert "Пост: Подъемник 1" in text
    # пользовательский ввод экранирован — иначе Telegram отклонит сообщение / можно подсунуть разметку
    assert "&lt;b&gt;Болат&lt;/b&gt; &amp; Ко" in text and "<script>" not in text
    assert "Подтверждена" not in text  # у pending нет строки статуса


async def test_keyboards_per_status_and_callback_roundtrip(session):
    w = await make_world(session)
    b = await make_booking(session, w, start=local_dt(DAY, "10:00"))

    kb = booking_keyboard(b)
    labels = [btn.text for btn in kb.inline_keyboard[0]]
    assert labels == ["✅ Подтвердить", "❌ Отклонить"]
    data = kb.inline_keyboard[0][0].callback_data
    assert len(data.encode()) <= 64
    parsed = BookingCb.unpack(data)
    assert parsed.action == "c" and parsed.id == b.id

    b.status = BookingStatus.CONFIRMED
    assert [btn.text for btn in booking_keyboard(b).inline_keyboard[0]] == ["🏁 Выполнено", "🚫 Отменить"]
    b.status = BookingStatus.REJECTED
    assert booking_keyboard(b) is None


async def test_whatsapp_button_opens_chat_with_ready_text(session):
    w = await make_world(session)
    b = await make_booking(
        session, w, start=dt.datetime(2030, 1, 16, 10, 0, tzinfo=ALMATY), client_name="Болат & Ко"
    )
    b.client_phone = "+7 (777) 123-45-67"  # в БД лежит E.164, но ссылка обязана пережить любой формат

    rows = booking_keyboard(b).inline_keyboard
    assert len(rows) == 2 and [btn.text for btn in rows[1]] == ["💬 Написать в WhatsApp"]
    parts = urlsplit(rows[1][0].url)
    assert parts.scheme + "://" + parts.netloc + parts.path == "https://wa.me/77771234567"
    # текст закодирован целиком: ни пробелов, ни сырых & и кавычек в ссылке
    assert not set(' &"') & set(parts.query.removeprefix("text="))
    assert parse_qs(parts.query)["text"] == [
        'Здравствуйте, Болат & Ко! Ваша запись в Nomad Auto на услугу "Замена масла" '
        "(16.01.2030 в 10:00) предварительно подтверждена. Ждем вас! Адрес: Алматы, ул. Тестовая, 1"
    ]

    b.status = BookingStatus.CONFIRMED
    text = parse_qs(urlsplit(whatsapp_url(b)).query)["text"][0]
    assert "(16.01.2030 в 10:00) подтверждена." in text and "предварительно" not in text

    for closed in (BookingStatus.REJECTED, BookingStatus.CANCELLED, BookingStatus.COMPLETED):
        b.status = closed
        assert booking_keyboard(b) is None


async def test_whatsapp_button_drops_text_when_url_is_too_long(session):
    w = await make_world(session)
    w.org.address = "ул. Очень Длинная, 1 " * 14  # 294 символа: в кодировке ссылка длиннее лимита
    b = await make_booking(session, w, start=local_dt(DAY, "10:00"))
    assert whatsapp_url(b) == "https://wa.me/77011234567"


async def test_render_today(session):
    w = await make_world(session)
    now = dt.datetime.now(UTC)
    assert "записей нет" in render_today("Nomad Auto", [], ALMATY, now)
    b = await make_booking(session, w, start=local_dt(DAY, "09:00"), car_plate="777AAA01")
    text = render_today("Nomad Auto", [b], ALMATY, now)
    assert "09:00–09:30" in text and "Toyota Camry 70, 2021" in text and "777AAA01" in text and "⏳" in text


async def test_booking_without_phone_and_car_renders_everywhere(session):
    # запись мастера «с улицы»: ни телефона, ни авто — карточка и расписание не падают и не печатают None
    w = await make_world(session)
    b = await make_booking(
        session, w, start=local_dt(DAY, "09:00"), status=BookingStatus.CONFIRMED,
        client_name="Клиент с улицы", client_phone=None, car_brand_model=None,
    )
    card = render_booking_message(b)
    today = render_today("Nomad Auto", [b], ALMATY, dt.datetime.now(UTC))
    for text in (card, today):
        assert "Клиент с улицы" in text and "None" not in text and "🚗" not in text and "Авто:" not in text
    assert "wa.me" not in card

    assert whatsapp_url(b) is None
    rows = booking_keyboard(b).inline_keyboard
    assert len(rows) == 1 and [btn.text for btn in rows[0]] == ["🏁 Выполнено", "🚫 Отменить"]

    b.car_plate = "777AAA01"  # только госномер, без марки
    assert "🚗 777AAA01" in render_today("Nomad Auto", [b], ALMATY, dt.datetime.now(UTC))
    assert "Авто: 777AAA01" in render_booking_message(b)


# ──────────────────── отправка уведомлений ────────────────────


async def test_booking_via_api_sends_notification_with_buttons(client, session, fake_bot):
    w = await make_world(session, chat_id=CHAT)
    r = await client.post("/api/v1/public/test-sto/book", json=booking_payload(w, DAY, "10:00"))
    assert r.status_code == 201

    assert len(fake_bot.sent) == 1
    msg = fake_bot.sent[0]
    assert msg["chat_id"] == CHAT
    assert "Новая запись на СТО: Nomad Auto" in msg["text"]
    assert [b.text for b in msg["reply_markup"].inline_keyboard[0]] == ["✅ Подтвердить", "❌ Отклонить"]

    saved = await session.scalar(select(Booking))
    await session.refresh(saved)
    assert saved.tg_message_id == 101  # id сообщения сохранён для последующего редактирования


async def test_no_booking_and_no_notification_when_chat_not_linked(client, session, fake_bot):
    # Без привязанного чата заявку никто бы не увидел: виджет записи закрыт (409), боту отправлять нечего
    w = await make_world(session, chat_id=None)
    r = await client.post("/api/v1/public/test-sto/book", json=booking_payload(w, DAY, "10:00"))
    assert r.status_code == 409 and r.json()["code"] == "online_booking_unavailable"
    assert fake_bot.sent == [] and (await session.scalar(select(Booking))) is None


async def test_telegram_failure_never_breaks_booking(client, session):
    w = await make_world(session, chat_id=CHAT)
    telegram.bot = FakeBot(fail=True)
    try:
        r = await client.post("/api/v1/public/test-sto/book", json=booking_payload(w, DAY, "10:00"))
    finally:
        telegram.bot = None
    assert r.status_code == 201  # клиент записан, даже если Telegram лежит
    assert (await session.scalar(select(Booking))) is not None


async def test_service_swallows_errors_when_disabled():
    await TelegramService().notify_new_booking(uuid.uuid4())  # bot=None → no-op


# ──────────────────── смена статусов ────────────────────


async def test_transition_rules(session):
    w = await make_world(session, chat_id=CHAT)
    b = await make_booking(session, w, start=local_dt(DAY, "10:00"))

    with pytest.raises(Forbidden):  # чужой чат
        await booking_service.transition_booking(session, b.id, BookingStatus.CONFIRMED, actor_chat_id=999)
    with pytest.raises(InvalidTransition):  # pending → completed нельзя
        await booking_service.transition_booking(session, b.id, BookingStatus.COMPLETED, actor_chat_id=CHAT)

    await booking_service.transition_booking(session, b.id, BookingStatus.CONFIRMED, actor_chat_id=CHAT)
    await booking_service.transition_booking(session, b.id, BookingStatus.COMPLETED, actor_chat_id=CHAT)
    with pytest.raises(InvalidTransition):  # из финального статуса выхода нет
        await booking_service.transition_booking(session, b.id, BookingStatus.CANCELLED, actor_chat_id=CHAT)


# ──────────────────── хэндлеры бота (с подменой Message/CallbackQuery) ────────────────────


class FakeMessage(Message):
    """Настоящий aiogram Message (проходит isinstance), но без сети."""

    answers: list = []
    answer_kwargs: list = []
    edits: list = []

    async def answer(self, text, **kw):
        FakeMessage.answers.append(text)
        FakeMessage.answer_kwargs.append(kw)

    async def edit_text(self, text, **kw):
        FakeMessage.edits.append((text, kw.get("reply_markup")))


class FakeCallback(CallbackQuery):
    toasts: list = []

    async def answer(self, text=None, show_alert=None, **kw):
        FakeCallback.toasts.append((text, bool(show_alert)))


@pytest.fixture(autouse=True)
def _reset_fakes():
    FakeMessage.answers, FakeMessage.answer_kwargs = [], []
    FakeMessage.edits, FakeCallback.toasts = [], []


def make_msg(chat_id: int) -> FakeMessage:
    return FakeMessage(message_id=1, date=dt.datetime.now(UTC), chat=Chat(id=chat_id, type="private"))


def make_cb(chat_id: int, action: str, booking_id) -> tuple[FakeCallback, BookingCb]:
    cb = FakeCallback(
        id="1", from_user=User(id=1, is_bot=False, first_name="Owner"), chat_instance="x", message=make_msg(chat_id)
    )
    return cb, BookingCb(action=action, id=booking_id)


async def test_callback_confirm_updates_db_and_message(session):
    w = await make_world(session, chat_id=CHAT)
    b = await make_booking(session, w, start=local_dt(DAY, "10:00"))

    cb, data = make_cb(CHAT, "c", b.id)
    await handlers.on_booking_action(cb, data)

    await session.refresh(b)
    assert b.status == BookingStatus.CONFIRMED
    text, markup = FakeMessage.edits[-1]
    assert "✅ Подтвердил Owner" in text  # в карточке подписано, кто нажал
    assert [x.text for x in markup.inline_keyboard[0]] == ["🏁 Выполнено", "🚫 Отменить"]
    assert FakeCallback.toasts[-1] == ("Запись подтверждена", False)


async def test_callback_reject_frees_slot_and_removes_buttons(session):
    w = await make_world(session, chat_id=CHAT, bays=1)
    b = await make_booking(session, w, start=local_dt(DAY, "10:00"))

    cb, data = make_cb(CHAT, "r", b.id)
    await handlers.on_booking_action(cb, data)

    await session.refresh(b)
    assert b.status == BookingStatus.REJECTED
    assert FakeMessage.edits[-1][1] is None  # кнопок больше нет
    await make_booking(session, w, start=local_dt(DAY, "10:00"))  # слот снова свободен


async def test_callback_double_tap_is_idempotent(session):
    w = await make_world(session, chat_id=CHAT)
    b = await make_booking(session, w, start=local_dt(DAY, "10:00"))
    for _ in range(2):
        cb, data = make_cb(CHAT, "c", b.id)
        await handlers.on_booking_action(cb, data)
    assert FakeCallback.toasts[-1] == ("Запись уже обработана", False)
    await session.refresh(b)
    assert b.status == BookingStatus.CONFIRMED


async def test_callback_from_foreign_chat_is_denied(session):
    w = await make_world(session, chat_id=CHAT)
    b = await make_booking(session, w, start=local_dt(DAY, "10:00"))

    cb, data = make_cb(777_777, "c", b.id)
    await handlers.on_booking_action(cb, data)

    await session.refresh(b)
    assert b.status == BookingStatus.PENDING
    assert FakeCallback.toasts[-1] == ("Нет доступа к этой записи", True)
    assert FakeMessage.edits == []


async def test_start_binds_chat_and_rotates_token(session):
    w = await make_world(session, chat_id=None)
    old_token = w.org.telegram_bind_token

    await handlers.cmd_start(make_msg(CHAT), CommandObject(prefix="/", command="start", args=old_token))
    assert "Чат привязан к СТО" in FakeMessage.answers[-1] and "Nomad Auto" in FakeMessage.answers[-1]

    org = await session.scalar(select(Organization))
    await session.refresh(org)
    assert org.telegram_chat_id == CHAT and org.telegram_bind_token != old_token

    # старая ссылка больше не работает — нельзя перехватить уведомления
    await handlers.cmd_start(make_msg(888), CommandObject(prefix="/", command="start", args=old_token))
    assert "недействительна" in FakeMessage.answers[-1]
    await session.refresh(org)
    assert org.telegram_chat_id == CHAT


async def test_start_without_token_for_linked_chat_reports_binding(session):
    await make_world(session, chat_id=CHAT)
    await handlers.cmd_start(make_msg(CHAT), CommandObject(prefix="/", command="start", args=""))
    text = FakeMessage.answers[-1]
    assert "Бот привязан к СТО" in text and "Nomad Auto" in text and "/schedule, /login" in text
    assert "не привязан ни к одному" not in text
    keyboard = FakeMessage.answer_kwargs[-1]["reply_markup"].keyboard
    assert [b.text for row in keyboard for b in row] == [handlers.BTN_LOGIN, handlers.BTN_SCHEDULE]


async def test_start_binding_attaches_keyboard(session):
    w = await make_world(session, chat_id=None)
    token = w.org.telegram_bind_token
    await handlers.cmd_start(make_msg(CHAT), CommandObject(prefix="/", command="start", args=token))
    assert FakeMessage.answer_kwargs[-1]["reply_markup"] is not None


async def test_start_in_group_has_no_keyboard(session):
    await make_world(session, chat_id=CHAT)
    group = FakeMessage(
        message_id=1, date=dt.datetime.now(UTC), chat=Chat(id=CHAT, type="supergroup", title="g")
    )
    await handlers.cmd_start(group, CommandObject(prefix="/", command="start", args=None))
    assert FakeMessage.answer_kwargs[-1]["reply_markup"] is None


async def test_keyboard_buttons_are_routed_to_today_and_login():
    def routed(text: str) -> set[str]:
        msg = Message(message_id=1, date=dt.datetime.now(UTC), chat=Chat(id=CHAT, type="private"), text=text)
        return {
            h.callback.__name__
            for h in handlers.router.message.handlers
            for f in h.filters
            if getattr(f, "magic", None) is not None and f.callback(msg)
        }

    assert routed(handlers.BTN_TODAY) == {"cmd_today"}  # старая кнопка продолжает работать
    assert routed(handlers.BTN_SCHEDULE) == {"cmd_schedule"}
    assert routed(handlers.BTN_LOGIN) == {"cmd_login"}
    assert routed("📅 Записи на сегодня!") == set()


async def test_register_commands_ok_and_failure_is_swallowed(caplog):
    from app.bot import setup

    class Bot:
        def __init__(self, fail):
            self.fail, self.commands = fail, None

        async def set_my_commands(self, commands):
            if self.fail:
                raise RuntimeError("network down")
            self.commands = commands

    ok = Bot(False)
    await setup.register_commands(ok)
    assert [c.command for c in ok.commands] == ["login", "schedule"]

    with caplog.at_level("WARNING"):
        await setup.register_commands(Bot(True))
    assert "set_my_commands" in caplog.text


async def test_start_without_token_and_today_without_link():
    await handlers.cmd_start(make_msg(CHAT), CommandObject(prefix="/", command="start", args=None))
    assert "AutoSlot" in FakeMessage.answers[-1]
    await handlers.cmd_today(make_msg(CHAT))
    assert "не привязан" in FakeMessage.answers[-1]


async def test_today_lists_only_todays_active_bookings(session):
    w = await make_world(session, chat_id=CHAT)
    today = dt.datetime.now(ALMATY).date()
    await make_booking(session, w, bay=0, start=local_dt(today, "09:00"), car_brand_model="Kia Rio")
    await make_booking(session, w, bay=1, start=local_dt(today, "11:00"), status=BookingStatus.CONFIRMED, car_brand_model="BMW X5")
    await make_booking(session, w, bay=0, start=local_dt(today, "13:00"), status=BookingStatus.REJECTED, car_brand_model="Lada")
    await make_booking(session, w, bay=0, start=local_dt(today + dt.timedelta(days=1), "09:00"), car_brand_model="Завтрашняя")

    await handlers.cmd_today(make_msg(CHAT))
    text = FakeMessage.answers[-1]
    assert "Kia Rio" in text and "BMW X5" in text
    assert "Lada" not in text and "Завтрашняя" not in text
    assert text.index("Kia Rio") < text.index("BMW X5")  # по времени


def make_schedule_cb(chat_id: int, offset: int) -> tuple[FakeCallback, ScheduleCb]:
    cb = FakeCallback(
        id="1", from_user=User(id=1, is_bot=False, first_name="Owner"), chat_instance="x", message=make_msg(chat_id)
    )
    return cb, ScheduleCb(offset=offset)


async def test_schedule_command_offers_today_and_tomorrow(session):
    await make_world(session, chat_id=CHAT)
    await handlers.cmd_schedule(make_msg(CHAT))
    buttons = FakeMessage.answer_kwargs[-1]["reply_markup"].inline_keyboard[0]
    assert [b.text for b in buttons] == ["Сегодня", "Завтра"]
    assert [ScheduleCb.unpack(b.callback_data).offset for b in buttons] == [0, 1]
    assert all(len(b.callback_data.encode()) <= 64 for b in buttons)


async def test_schedule_command_requires_linked_chat():
    await handlers.cmd_schedule(make_msg(CHAT))
    assert "не привязан" in FakeMessage.answers[-1]


async def test_schedule_buttons_show_each_day_and_keep_switcher(session):
    w = await make_world(session, chat_id=CHAT)
    today = dt.datetime.now(ALMATY).date()
    tomorrow = today + dt.timedelta(days=1)
    await make_booking(session, w, bay=0, start=local_dt(today, "09:00"), car_brand_model="Kia Rio")
    await make_booking(session, w, bay=0, start=local_dt(tomorrow, "10:00"), car_brand_model="Завтрашняя")
    await make_booking(
        session, w, bay=1, start=local_dt(tomorrow, "12:00"), status=BookingStatus.CANCELLED, car_brand_model="Отменённая"
    )

    cb, data = make_schedule_cb(CHAT, 0)
    await handlers.on_schedule(cb, data)
    text, markup = FakeMessage.edits[-1]
    assert "Сегодня" in text and f"{today:%d.%m}" in text
    assert "Kia Rio" in text and "Завтрашняя" not in text
    assert [b.text for b in markup.inline_keyboard[0]] == ["● Сегодня", "Завтра"]

    cb, data = make_schedule_cb(CHAT, 1)
    await handlers.on_schedule(cb, data)
    text, markup = FakeMessage.edits[-1]
    assert "Завтра" in text and f"{tomorrow:%d.%m}" in text
    assert "Завтрашняя" in text and "Kia Rio" not in text
    assert [b.text for b in markup.inline_keyboard[0]] == ["Сегодня", "● Завтра"]


async def test_schedule_empty_day_and_isolation(session):
    mine = await make_world(session, slug="mine", chat_id=CHAT)
    other = await make_world(session, slug="other", chat_id=CHAT + 1)
    tomorrow = dt.datetime.now(ALMATY).date() + dt.timedelta(days=1)
    await make_booking(session, other, bay=0, start=local_dt(tomorrow, "10:00"), car_brand_model="Чужая")

    cb, data = make_schedule_cb(CHAT, 1)
    await handlers.on_schedule(cb, data)
    text, _ = FakeMessage.edits[-1]
    assert "записей нет" in text and "Чужая" not in text
    assert mine.org.name in text


async def test_schedule_callback_rejects_unlinked_chat_and_bad_offset(session):
    await make_world(session, chat_id=CHAT)

    cb, data = make_schedule_cb(999, 0)
    await handlers.on_schedule(cb, data)
    assert FakeCallback.toasts[-1] == ("Чат не привязан к СТО", True) and FakeMessage.edits == []

    cb, data = make_schedule_cb(CHAT, 5)  # подделанный callback_data
    await handlers.on_schedule(cb, data)
    assert FakeMessage.edits == []


# ──────────────────── авто-истечение pending ────────────────────


async def test_expire_pending_rejects_or_confirms_per_org_setting(session):
    reject_w = await make_world(session, slug="a", pending_timeout_minutes=30, pending_timeout_action="reject")
    confirm_w = await make_world(session, slug="b", pending_timeout_minutes=30, pending_timeout_action="confirm")
    old = WORK_NOW - dt.timedelta(minutes=45)

    stale_reject = await make_booking(session, reject_w, start=local_dt(DAY, "10:00"), created_at=old)
    stale_confirm = await make_booking(session, confirm_w, start=local_dt(DAY, "10:00"), created_at=old)
    fresh = await make_booking(
        session, reject_w, bay=1, start=local_dt(DAY, "10:00"), created_at=WORK_NOW - dt.timedelta(minutes=5)
    )
    confirmed = await make_booking(
        session, reject_w, start=local_dt(DAY, "12:00"), created_at=old, status=BookingStatus.CONFIRMED
    )

    expired = await booking_service.expire_pending(session, now=WORK_NOW)
    await session.commit()
    assert {b.id for b in expired} == {stale_reject.id, stale_confirm.id}

    for b in (stale_reject, stale_confirm, fresh, confirmed):
        await session.refresh(b)
    assert stale_reject.status == BookingStatus.REJECTED
    assert stale_confirm.status == BookingStatus.CONFIRMED
    assert fresh.status == BookingStatus.PENDING  # свежая не тронута
    assert confirmed.status == BookingStatus.CONFIRMED


async def test_expiry_refreshes_telegram_message(session, fake_bot):
    w = await make_world(session, chat_id=CHAT, pending_timeout_minutes=10)
    old = WORK_NOW - dt.timedelta(minutes=20)
    b = await make_booking(session, w, start=local_dt(DAY, "10:00"), created_at=old, tg_message_id=4242)

    await booking_service.expire_pending(session, now=WORK_NOW)
    await session.commit()
    await telegram.refresh_booking_message(b.id)

    assert fake_bot.edited[-1]["message_id"] == 4242 and fake_bot.edited[-1]["chat_id"] == CHAT
    assert "Отклонена" in fake_bot.edited[-1]["text"]
    assert fake_bot.edited[-1]["reply_markup"] is None


# ──────────────────── webhook ────────────────────


@pytest.fixture
def webhook_mode(monkeypatch):
    from app.core.config import get_settings
    from pydantic import SecretStr

    s = get_settings()
    monkeypatch.setattr(s, "telegram_mode", "webhook")
    monkeypatch.setattr(s, "telegram_webhook_secret", SecretStr("s3cret"))


async def test_webhook_404_in_polling_mode(client):
    r = await client.post("/api/v1/webhooks/telegram", json={"update_id": 1})
    assert r.status_code == 404


async def test_webhook_requires_secret_header(client, webhook_mode):
    assert (await client.post("/api/v1/webhooks/telegram", json={"update_id": 1})).status_code == 403
    r = await client.post("/api/v1/webhooks/telegram", json={"update_id": 1}, headers={"X-Telegram-Bot-Api-Secret-Token": "wrong"})
    assert r.status_code == 403


async def test_webhook_503_when_bot_down_and_200_when_up(client, webhook_mode):
    headers = {"X-Telegram-Bot-Api-Secret-Token": "s3cret"}
    assert (await client.post("/api/v1/webhooks/telegram", json={"update_id": 1}, headers=headers)).status_code == 503

    from aiogram import Bot

    telegram.bot = Bot(token="123456:TEST")  # реальный объект, но сеть не трогается: хэндлеров на пустой апдейт нет
    try:
        r = await client.post("/api/v1/webhooks/telegram", json={"update_id": 1}, headers=headers)
    finally:
        await telegram.bot.session.close()
        telegram.bot = None
    assert r.status_code == 200 and r.json() == {"ok": True}
