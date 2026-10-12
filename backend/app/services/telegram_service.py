"""Уведомления владельцу СТО в Telegram: рендер сообщений, клавиатуры, отправка."""

import asyncio
import html
import logging
import re
import time
import uuid
from datetime import date, datetime, timezone
from urllib.parse import quote
from zoneinfo import ZoneInfo

from aiogram import Bot
from aiogram.exceptions import TelegramAPIError, TelegramBadRequest, TelegramRetryAfter
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup, LinkPreviewOptions
from sqlalchemy import update

from app.bot.callbacks import BookingCb, ScheduleCb
from app.core import database
from app.core.phone import format_phone
from app.models import Booking, BookingStatus
from app.services import booking_service

log = logging.getLogger(__name__)

_WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]
WHATSAPP_URL_MAX = 2048

STATUS_LINES: dict[BookingStatus, str] = {
    BookingStatus.PENDING: "",
    BookingStatus.CONFIRMED: "✅ Подтверждена",
    BookingStatus.REJECTED: "❌ Отклонена",
    BookingStatus.CANCELLED: "🚫 Отменена",
    BookingStatus.COMPLETED: "🏁 Выполнена",
}

# Та же строка статуса, но с именем нажавшего: «✅ Подтвердил Иван»
STATUS_ACTOR_LINES: dict[BookingStatus, str] = {
    BookingStatus.CONFIRMED: "✅ Подтвердил",
    BookingStatus.REJECTED: "❌ Отклонил",
    BookingStatus.CANCELLED: "🚫 Отменил",
    BookingStatus.COMPLETED: "🏁 Выполнено ·",
}

STATUS_ICON: dict[BookingStatus, str] = {
    BookingStatus.PENDING: "⏳",
    BookingStatus.CONFIRMED: "✅",
    BookingStatus.REJECTED: "❌",
    BookingStatus.CANCELLED: "🚫",
    BookingStatus.COMPLETED: "🏁",
}


def e(value: object) -> str:
    """Экранирование пользовательского текста для parse_mode=HTML."""
    return html.escape(str(value), quote=False)


def format_when(start: datetime, end: datetime, tz: ZoneInfo, now: datetime | None = None) -> str:
    """'Сегодня, 15:30 - 16:00' / 'Завтра, …' / '07.10 (Ср), …'."""
    now = now or datetime.now(timezone.utc)
    s, f = start.astimezone(tz), end.astimezone(tz)
    delta = (s.date() - now.astimezone(tz).date()).days
    if delta == 0:
        day = "Сегодня"
    elif delta == 1:
        day = "Завтра"
    else:
        day = f"{s:%d.%m} ({_WEEKDAYS[s.weekday()]})"
    return f"{day}, {s:%H:%M} - {f:%H:%M}"


def render_booking_message(booking: Booking, now: datetime | None = None) -> str:
    org, bay = booking.organization, booking.work_bay
    tz = ZoneInfo(org.timezone)

    lines = [
        f"🔔 <b>Новая запись на СТО: {e(org.name)}!</b>",
        f"Услуга: {e(booking.service_name)} ({booking.duration_min} мин)",
        f"Время: {format_when(booking.start_time, booking.end_time, tz, now)}",
    ]
    # Телефона и авто может не быть у записи мастера (Quick Booking)
    car = ", ".join(e(v) for v in (booking.car_brand_model, booking.car_plate) if v)
    if car:
        lines.append(f"Авто: {car}")
    client = f"Клиент: {e(booking.client_name)}"
    if booking.client_phone:
        wa_digits = booking.client_phone.lstrip("+")
        client += f' ({e(format_phone(booking.client_phone))}) · <a href="https://wa.me/{wa_digits}">WhatsApp</a>'
    lines += [client, f"Пост: {e(bay.name)}"]
    if booking.comment:
        lines.append(f"Комментарий: {e(booking.comment)}")
    status_line = STATUS_LINES[booking.status]
    if status_line and booking.status_actor:
        # Кнопки в группе жмёт любой участник — в карточке остаётся, кто именно
        status_line = f"{STATUS_ACTOR_LINES[booking.status]} {e(booking.status_actor)}"
    if status_line:
        lines += ["", f"<b>{status_line}</b>"]
    return "\n".join(lines)


def whatsapp_url(booking: Booking) -> str | None:
    """wa.me-ссылка на чат с клиентом с готовым текстом: мастеру остаётся нажать «Отправить».
    None — у записи нет телефона клиента."""
    if not booking.client_phone:
        return None
    org = booking.organization
    start = booking.start_time.astimezone(ZoneInfo(org.timezone))
    confirmed = "подтверждена" if booking.status == BookingStatus.CONFIRMED else "предварительно подтверждена"
    text = (
        f"Здравствуйте, {booking.client_name}! Ваша запись в {org.name} на услугу "
        f'"{booking.service_name}" ({start:%d.%m.%Y} в {start:%H:%M}) {confirmed}. '
        f"Ждем вас! Адрес: {org.address}"
    )
    base = "https://wa.me/" + re.sub(r"\D", "", booking.client_phone)
    url = f"{base}?text={quote(text, safe='')}"
    # Слишком длинную ссылку Telegram может отклонить вместе со всей карточкой — тогда открываем чат без текста
    return url if len(url) <= WHATSAPP_URL_MAX else base


def booking_keyboard(booking: Booking) -> InlineKeyboardMarkup | None:
    def btn(text: str, action: str) -> InlineKeyboardButton:
        return InlineKeyboardButton(text=text, callback_data=BookingCb(action=action, id=booking.id).pack())

    if booking.status == BookingStatus.PENDING:
        actions = [btn("✅ Подтвердить", "c"), btn("❌ Отклонить", "r")]
    elif booking.status == BookingStatus.CONFIRMED:
        actions = [btn("🏁 Выполнено", "d"), btn("🚫 Отменить", "x")]
    else:
        return None
    rows = [actions]
    url = whatsapp_url(booking)
    if url:
        rows.append([InlineKeyboardButton(text="💬 Написать в WhatsApp", url=url)])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def _booking_rows(bookings: list[Booking], tz: ZoneInfo) -> str:
    rows = []
    for b in bookings:
        s, f = b.start_time.astimezone(tz), b.end_time.astimezone(tz)
        row = f"{STATUS_ICON[b.status]} <b>{s:%H:%M}–{f:%H:%M}</b> · {e(b.service_name)}"
        # Телефона и авто может не быть у записи мастера (Quick Booking)
        if b.car_brand_model:
            row += f"\n    🚗 {e(b.car_brand_model)}" + (f" ({e(b.car_plate)})" if b.car_plate else "")
        elif b.car_plate:
            row += f"\n    🚗 {e(b.car_plate)}"
        phone = f" {e(format_phone(b.client_phone))}" if b.client_phone else ""
        rows.append(row + f"\n    👤 {e(b.client_name)}{phone} · {e(b.work_bay.name)}")
    return "\n\n".join(rows)


def render_today(org_name: str, bookings: list[Booking], tz: ZoneInfo, now: datetime | None = None) -> str:
    now = now or datetime.now(timezone.utc)
    header = f"📅 <b>Записи на сегодня — {e(org_name)}</b> ({now.astimezone(tz):%d.%m})"
    if not bookings:
        return header + "\n\nНа сегодня записей нет."
    return header + "\n\n" + _booking_rows(bookings, tz)


SCHEDULE_DAYS = ("Сегодня", "Завтра")


def schedule_keyboard(selected: int | None = None) -> InlineKeyboardMarkup:
    """[Сегодня] [Завтра]; выбранный день отмечен точкой."""
    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(
                    text=("● " if i == selected else "") + label, callback_data=ScheduleCb(offset=i).pack()
                )
                for i, label in enumerate(SCHEDULE_DAYS)
            ]
        ]
    )


def render_schedule(org_name: str, bookings: list[Booking], tz: ZoneInfo, day: date, offset: int) -> str:
    """Записи СТО на конкретный день; offset — 0 (сегодня) или 1 (завтра), только для заголовка."""
    header = f"📅 <b>Расписание — {e(org_name)}</b>\n{SCHEDULE_DAYS[offset]}, {day:%d.%m}"
    if not bookings:
        return header + f"\n\nНа {SCHEDULE_DAYS[offset].lower()} записей нет."
    return header + "\n\n" + _booking_rows(bookings, tz)


class TelegramService:
    """Тонкая обёртка над Bot. Если токен не задан, bot=None и всё превращается в no-op с логом.

    Сессию БД на время сетевого вызова не держим: читаем данные, закрываем сессию, идём в Telegram,
    результат пишем отдельной короткой сессией. Иначе зависший Telegram исчерпал бы пул соединений.
    """

    # Паузы между попытками сообщить об отмене клиентом (в БД эта отправка не отслеживается)
    CANCEL_RETRY_DELAYS: tuple[float, ...] = (1.0, 3.0)
    MAX_FLOOD_SLEEP = 30.0

    def __init__(self) -> None:
        self.bot: Bot | None = None
        self._paused_until = 0.0  # time.monotonic(): до этого момента Telegram просил не писать (429)

    @property
    def flood_paused(self) -> bool:
        return time.monotonic() < self._paused_until

    def _pause(self, exc: TelegramRetryAfter) -> None:
        self._paused_until = time.monotonic() + float(exc.retry_after)

    async def notify_new_booking(self, booking_id: uuid.UUID) -> bool:
        """Отправляет карточку записи в чат СТО. True — доставлено (или уже было доставлено).

        Никогда не бросает исключений. Недоставленное остаётся с notified_at=NULL —
        его дошлёт retry_undelivered из фонового воркера.
        """
        try:
            if self.bot is None:
                log.info("Telegram disabled: booking %s created without notification", booking_id)
                return False
            if self.flood_paused:
                return False
            async with database.SessionLocal() as session:
                booking = await booking_service.get_booking(session, booking_id)
                if booking.notified_at is not None:
                    return True
                chat_id = booking.organization.telegram_chat_id
                if chat_id is None:
                    log.warning(
                        "Org %s has no Telegram chat linked: booking %s not announced",
                        booking.organization.slug, booking_id,
                    )
                    return False
                text = render_booking_message(booking)
                keyboard = booking_keyboard(booking)

            msg = await self.bot.send_message(
                chat_id, text, reply_markup=keyboard, link_preview_options=LinkPreviewOptions(is_disabled=True)
            )

            async with database.SessionLocal() as session:
                await session.execute(
                    update(Booking)
                    .where(Booking.id == booking_id)
                    .values(tg_message_id=msg.message_id, notified_at=datetime.now(timezone.utc))
                )
                await session.commit()
            return True
        except TelegramRetryAfter as exc:
            self._pause(exc)
            log.warning("Telegram flood limit: booking %s will be announced in %ss", booking_id, exc.retry_after)
        except TelegramAPIError:
            log.exception("Telegram API error while notifying about booking %s", booking_id)
        except Exception:
            log.exception("Unexpected error while notifying about booking %s", booking_id)
        return False

    async def retry_undelivered(self, *, now: datetime | None = None) -> int:
        """Досылает уведомления о записях, которые не дошли (сбой сети, 429, рестарт). Возвращает число доставленных."""
        if self.bot is None or self.flood_paused:
            return 0
        try:
            async with database.SessionLocal() as session:
                ids = await booking_service.undelivered_booking_ids(session, now=now)
        except Exception:
            log.exception("Cannot load undelivered bookings")
            return 0
        delivered = 0
        for booking_id in ids:
            if self.flood_paused:
                break
            if await self.notify_new_booking(booking_id):
                delivered += 1
        return delivered

    async def refresh_booking_message(self, booking_id: uuid.UUID) -> None:
        """Обновляет текст/кнопки исходного сообщения (например, после авто-истечения pending)."""
        try:
            if self.bot is None:
                return
            async with database.SessionLocal() as session:
                booking = await booking_service.get_booking(session, booking_id)
                chat_id = booking.organization.telegram_chat_id
                message_id = booking.tg_message_id
                if chat_id is None or message_id is None:
                    return
                text = render_booking_message(booking)
                keyboard = booking_keyboard(booking)
            await self.bot.edit_message_text(
                text,
                chat_id=chat_id,
                message_id=message_id,
                reply_markup=keyboard,
                link_preview_options=LinkPreviewOptions(is_disabled=True),
            )
        except TelegramBadRequest as exc:
            if "not modified" not in str(exc):
                log.exception("Cannot refresh Telegram message for booking %s", booking_id)
        except Exception:
            log.exception("Cannot refresh Telegram message for booking %s", booking_id)

    async def notify_client_cancelled(self, booking_id: uuid.UUID) -> None:
        """Клиент отменил запись по ссылке: обновляем исходную карточку и пишем отдельное сообщение."""
        await self.refresh_booking_message(booking_id)
        try:
            if self.bot is None:
                return
            async with database.SessionLocal() as session:
                booking = await booking_service.get_booking(session, booking_id)
                chat_id = booking.organization.telegram_chat_id
                if chat_id is None:
                    return
                tz = ZoneInfo(booking.organization.timezone)
                reply_to = booking.tg_message_id
                text = (
                    f"🚫 <b>Клиент отменил запись</b>\n"
                    f"{e(booking.client_name)}"
                    + (f" ({e(format_phone(booking.client_phone))})" if booking.client_phone else "")
                    + "\n"
                    f"{e(booking.service_name)}, {format_when(booking.start_time, booking.end_time, tz)}\n"
                    f"Пост: {e(booking.work_bay.name)} освобождён"
                )
        except Exception:
            log.exception("Cannot notify about client cancellation of booking %s", booking_id)
            return

        delays = (*self.CANCEL_RETRY_DELAYS, None)  # None — попытка последняя
        for attempt, delay in enumerate(delays, start=1):
            try:
                await self.bot.send_message(
                    chat_id,
                    text,
                    reply_to_message_id=reply_to,
                    allow_sending_without_reply=True,
                    link_preview_options=LinkPreviewOptions(is_disabled=True),
                )
                return
            except Exception as exc:
                if delay is None:
                    log.exception("Cannot notify about client cancellation of booking %s", booking_id)
                    return
                if isinstance(exc, TelegramRetryAfter):
                    delay = min(float(exc.retry_after), self.MAX_FLOOD_SLEEP)
                log.warning(
                    "Client cancellation of booking %s not delivered (attempt %d): %s", booking_id, attempt, exc
                )
                await asyncio.sleep(delay)

    async def send_password_reset(self, chat_id: int, full_name: str, reset_url: str) -> bool:
        """Ссылка сброса пароля в личный чат сотрудника (id личного чата = id пользователя Telegram).
        Никогда не бросает исключений: запрос «Забыли пароль?» отвечает одинаково при любом исходе."""
        try:
            if self.bot is None:
                log.info("Telegram disabled: password reset link not sent")
                return False
            await self.bot.send_message(
                chat_id,
                f"🔐 <b>Сброс пароля — {e(full_name)}</b>\n\n"
                f"{e(reset_url)}\n\n"
                "Ссылка одноразовая и действует 24 часа. Никому её не пересылайте.\n"
                "Если вы не запрашивали сброс, просто не открывайте её: пароль останется прежним.",
                link_preview_options=LinkPreviewOptions(is_disabled=True),
            )
            return True
        except Exception:
            log.exception("Cannot send password reset link to Telegram chat %s", chat_id)
            return False


telegram = TelegramService()
