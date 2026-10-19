"""Предрелизный пакет: картинки вне выборок записей, надёжные уведомления, суточные лимиты, дедлок → 409."""

import datetime as dt
from types import SimpleNamespace

import pytest
from aiogram.exceptions import TelegramAPIError, TelegramRetryAfter
from sqlalchemy import select
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import DBAPIError

from app.core import database
from app.core.config import get_settings
from app.main import ensure_webhook
from app.models import Booking, BookingStatus
from app.services import booking_service
from app.services.telegram_service import telegram
from tests.conftest import FakeBot
from tests.factories import ALMATY, booking_payload, local_dt, make_booking, make_world, next_weekday

CHAT = 777_001
DAY = next_weekday(4)
UTC = dt.timezone.utc
# Среда, 12:00 в Алматы: таймер pending идёт только в рабочие часы, поэтому «сейчас» в тестах закреплено
WORK_NOW = dt.datetime(2030, 1, 16, 12, 0, tzinfo=ALMATY)
BOOK = "/api/v1/public/test-sto/book"
PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="


# ───────────────────────── C2: картинки не едут с каждой записью ─────────────────────────


def test_booking_select_does_not_load_org_images():
    sql = str(select(Booking).compile(dialect=postgresql.dialect()))
    assert "logo_url" not in sql and "banner_url" not in sql
    assert "organizations_1.name" in sql  # сама организация по-прежнему приезжает JOIN'ом


async def test_public_org_still_returns_images(client, session):
    w = await make_world(session)
    w.org.logo_url = PNG
    await session.commit()

    theme = (await client.get("/api/v1/public/test-sto")).json()["theme"]
    # С P1-2 вместо base64 — ссылка на файл (подробно в test_public_images.py)
    assert theme["logoUrl"].startswith("/api/v1/public/test-sto/logo?v=") and theme["bannerUrl"] is None
    assert (await client.get(theme["logoUrl"])).status_code == 200
    # и запись при этом создаётся/читается без обращения к картинкам
    r = await client.post(BOOK, json=booking_payload(w, DAY, "10:00"))
    assert r.status_code == 201


# ───────────────────────── M1: дедлок на EXCLUDE = занятый пост ─────────────────────────


def _db_error(sqlstate: str) -> DBAPIError:
    return DBAPIError("INSERT", {}, SimpleNamespace(sqlstate=sqlstate))


def test_deadlock_is_treated_as_bay_conflict():
    assert booking_service.is_bay_conflict(_db_error("23P01"))
    assert booking_service.is_bay_conflict(_db_error("40P01"))
    assert not booking_service.is_bay_conflict(_db_error("23505"))  # прочие ошибки не глотаем
    assert not booking_service.is_exclusion_violation(_db_error("40P01"))


# ───────────────────────── H2/M2: уведомления ─────────────────────────


@pytest.fixture(autouse=True)
def _reset_flood_pause():
    yield
    telegram._paused_until = 0.0
    telegram.bot = None


async def _only_booking(session) -> Booking:
    booking = await session.scalar(select(Booking))
    await session.refresh(booking)
    return booking


async def test_failed_notification_is_redelivered_by_worker(client, session):
    w = await make_world(session, chat_id=CHAT)
    telegram.bot = FakeBot(fail=True)
    assert (await client.post(BOOK, json=booking_payload(w, DAY, "10:00"))).status_code == 201
    booking = await _only_booking(session)
    assert booking.notified_at is None and booking.tg_message_id is None

    bot = telegram.bot = FakeBot()
    # свежую запись воркер не трогает: её ещё может отправлять фоновая задача эндпоинта
    assert await telegram.retry_undelivered() == 0 and bot.sent == []

    later = dt.datetime.now(UTC) + dt.timedelta(minutes=2)
    assert await telegram.retry_undelivered(now=later) == 1
    assert len(bot.sent) == 1 and bot.sent[0]["chat_id"] == CHAT
    await session.refresh(booking)
    assert booking.notified_at is not None and booking.tg_message_id == 101

    # доставленное повторно не шлём
    assert await telegram.retry_undelivered(now=later) == 0 and len(bot.sent) == 1
    assert await telegram.notify_new_booking(booking.id) is True and len(bot.sent) == 1


async def test_worker_skips_closed_and_manual_bookings(session):
    w = await make_world(session, chat_id=CHAT)
    old = dt.datetime.now(UTC) - dt.timedelta(minutes=5)
    await make_booking(session, w, start=local_dt(DAY, "10:00"), created_at=old, status=BookingStatus.CANCELLED)
    await make_booking(session, w, start=local_dt(DAY, "11:00"), created_at=old, source="manual_admin")
    too_old = dt.datetime.now(UTC) - dt.timedelta(hours=30)
    await make_booking(session, w, start=local_dt(DAY, "12:00"), created_at=too_old)
    bot = telegram.bot = FakeBot()
    assert await telegram.retry_undelivered() == 0 and bot.sent == []


async def test_flood_limit_pauses_sending(session):
    w = await make_world(session, chat_id=CHAT)
    old = dt.datetime.now(UTC) - dt.timedelta(minutes=5)
    first = await make_booking(session, w, bay=0, start=local_dt(DAY, "10:00"), created_at=old)
    await make_booking(session, w, bay=1, start=local_dt(DAY, "10:00"), created_at=old)

    class FloodBot(FakeBot):
        calls = 0

        async def send_message(self, chat_id, text, **kwargs):
            FloodBot.calls += 1
            raise TelegramRetryAfter(method=None, message="Too Many Requests", retry_after=30)

    telegram.bot = FloodBot()
    assert await telegram.retry_undelivered() == 0
    assert FloodBot.calls == 1 and telegram.flood_paused  # вторую запись даже не пытались отправить
    assert await telegram.notify_new_booking(first.id) is False and FloodBot.calls == 1


async def test_db_connection_is_not_held_during_telegram_calls(session):
    w = await make_world(session, chat_id=CHAT)
    booking = await make_booking(session, w, start=local_dt(DAY, "10:00"), tg_message_id=None)
    seen: list[int] = []

    class ProbeBot(FakeBot):
        async def send_message(self, chat_id, text, **kwargs):
            seen.append(database.engine.pool.checkedout())
            return await super().send_message(chat_id, text, **kwargs)

        async def edit_message_text(self, text, **kwargs):
            seen.append(database.engine.pool.checkedout())

    telegram.bot = ProbeBot()
    assert await telegram.notify_new_booking(booking.id) is True
    await telegram.refresh_booking_message(booking.id)
    await telegram.notify_client_cancelled(booking.id)
    assert len(seen) == 4 and set(seen) == {0}  # send, edit, edit (отмена), send


async def test_client_cancel_notice_is_retried(session, monkeypatch):
    w = await make_world(session, chat_id=CHAT)
    booking = await make_booking(session, w, start=local_dt(DAY, "10:00"), status=BookingStatus.CANCELLED)
    monkeypatch.setattr(telegram, "CANCEL_RETRY_DELAYS", (0, 0))

    class FlakyBot(FakeBot):
        failures = 2

        async def send_message(self, chat_id, text, **kwargs):
            if FlakyBot.failures:
                FlakyBot.failures -= 1
                raise TelegramAPIError(method=None, message="boom")
            return await super().send_message(chat_id, text, **kwargs)

    bot = telegram.bot = FlakyBot()
    await telegram.notify_client_cancelled(booking.id)
    assert len(bot.sent) == 1 and "Клиент отменил запись" in bot.sent[0]["text"]

    FlakyBot.failures = 10  # все попытки неудачны — исключение наружу не выходит
    await telegram.notify_client_cancelled(booking.id)
    assert len(bot.sent) == 1


async def test_pending_timer_starts_at_delivery(session):
    w = await make_world(session, chat_id=CHAT, pending_timeout_minutes=30, pending_timeout_action="reject")
    now = WORK_NOW
    old = now - dt.timedelta(minutes=45)

    undelivered = await make_booking(session, w, bay=0, start=local_dt(DAY, "10:00"), created_at=old)
    delivered_recently = await make_booking(
        session, w, bay=1, start=local_dt(DAY, "10:00"), created_at=old, notified_at=now - dt.timedelta(minutes=5)
    )
    delivered_long_ago = await make_booking(
        session, w, bay=0, start=local_dt(DAY, "12:00"), created_at=old, notified_at=old
    )
    gave_up = await make_booking(
        session, w, bay=1, start=local_dt(DAY, "12:00"), created_at=now - dt.timedelta(hours=30)
    )

    expired = await booking_service.expire_pending(session, now=now, require_delivery=True)
    await session.commit()
    # недоставленную не трогаем, пока идут повторы; доставленную — через таймаут от доставки
    assert {b.id for b in expired} == {delivered_long_ago.id, gave_up.id}
    for b in (undelivered, delivered_recently):
        await session.refresh(b)
        assert b.status == BookingStatus.PENDING

    # бот выключен (require_delivery=False): таймер идёт от создания, как раньше
    expired = await booking_service.expire_pending(session, now=now)
    await session.commit()
    assert {b.id for b in expired} == {undelivered.id}


async def test_pending_without_linked_chat_expires_from_creation(session):
    w = await make_world(session, chat_id=None, pending_timeout_minutes=30)
    old = WORK_NOW - dt.timedelta(minutes=45)
    booking = await make_booking(session, w, start=local_dt(DAY, "10:00"), created_at=old)
    expired = await booking_service.expire_pending(session, now=WORK_NOW, require_delivery=True)
    assert [b.id for b in expired] == [booking.id]


# ───────────────────────── H3: вебхук ставится с повторами ─────────────────────────


async def test_ensure_webhook_retries_until_success(caplog):
    class Bot:
        failures, calls = 2, []

        async def set_webhook(self, url, **kwargs):
            if Bot.failures:
                Bot.failures -= 1
                raise RuntimeError("network is unreachable")
            Bot.calls.append((url, kwargs))

    with caplog.at_level("WARNING"):
        await ensure_webhook(Bot(), "https://x.kz/hook", "s3cret", ["message"], delays=(0,))
    assert Bot.calls == [("https://x.kz/hook", {"secret_token": "s3cret", "allowed_updates": ["message"]})]
    assert caplog.text.count("Не удалось поставить Telegram webhook") == 2


# ───────────────────────── H1: суточные лимиты ─────────────────────────


async def test_no_daily_limit_per_ip(client, session, monkeypatch):
    # За одним IP мобильного оператора — тысячи абонентов: разные клиенты с одного адреса не блокируются
    monkeypatch.setattr(get_settings(), "rate_limit_enabled", True)
    w = await make_world(session, bays=1)

    hours = ("09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00")
    codes = [
        (await client.post(BOOK, json=booking_payload(w, DAY, hhmm, client_phone=f"+7 701 555 10 {i:02d}"))).status_code
        for i, hhmm in enumerate(hours)
    ]
    assert codes == [201] * len(hours)  # прежний суточный лимит по IP был 6


async def test_daily_limit_per_org(client, session, monkeypatch):
    monkeypatch.setattr(get_settings(), "booking_daily_limit_per_org", 2)
    w = await make_world(session, bays=1)
    other = await make_world(session, slug="other-sto", bays=1)

    first = await client.post(BOOK, json=booking_payload(w, DAY, "10:00"))
    assert first.status_code == 201
    assert (await client.post(BOOK, json=booking_payload(w, DAY, "11:00"))).status_code == 201
    # отмена лимит не возвращает: иначе его обходит скрипт «создал — отменил»
    token = first.json()["manage_token"]
    assert (await client.post(f"/api/v1/public/test-sto/bookings/{token}/cancel")).status_code == 200

    r = await client.post(BOOK, json=booking_payload(w, DAY, "12:00"))
    assert r.status_code == 409 and r.json()["code"] == "org_daily_limit"
    assert w.org.phone in r.json()["detail"]

    # чужое СТО и записи мастера лимит не задевает
    r = await client.post("/api/v1/public/other-sto/book", json=booking_payload(other, DAY, "10:00"))
    assert r.status_code == 201
    manual = await booking_service.create_manual_booking(
        session, w.org, w.s30, day=DAY, start_at=dt.time(13, 0),
        client_name="Болат", client_phone="+77011112233", car_brand_model="Kia Rio",
    )
    await session.commit()
    assert manual.status == BookingStatus.CONFIRMED
