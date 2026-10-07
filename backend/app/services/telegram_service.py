"""Уведомления владельцу СТО в Telegram: рендер сообщений, клавиатуры, отправка."""

import html
import logging
import uuid
from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo

from aiogram import Bot
from aiogram.exceptions import TelegramAPIError, TelegramBadRequest
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup, LinkPreviewOptions

from app.bot.callbacks import BookingCb, ScheduleCb
from app.core import database
from app.core.phone import format_phone
from app.models import Booking, BookingStatus
from app.services import booking_service

log = logging.getLogger(__name__)

_WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]

STATUS_LINES: dict[BookingStatus, str] = {
    BookingStatus.PENDING: "",
    BookingStatus.CONFIRMED: "✅ Подтверждена",
    BookingStatus.REJECTED: "❌ Отклонена",
    BookingStatus.CANCELLED: "🚫 Отменена",
    BookingStatus.COMPLETED: "🏁 Выполнена",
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
    org, service, bay = booking.organization, booking.service, booking.work_bay
    tz = ZoneInfo(org.timezone)
    wa_digits = booking.client_phone.lstrip("+")

    lines = [
        f"🔔 <b>Новая запись на СТО: {e(org.name)}!</b>",
        f"Услуга: {e(service.name)} ({service.duration_minutes} мин)",
        f"Время: {format_when(booking.start_time, booking.end_time, tz, now)}",
        f"Авто: {e(booking.car_brand_model)}" + (f", {e(booking.car_plate)}" if booking.car_plate else ""),
        f"Клиент: {e(booking.client_name)} ({e(format_phone(booking.client_phone))}) "
        f'· <a href="https://wa.me/{wa_digits}">WhatsApp</a>',
        f"Пост: {e(bay.name)}",
    ]
    if booking.comment:
        lines.append(f"Комментарий: {e(booking.comment)}")
    status_line = STATUS_LINES[booking.status]
    if status_line:
        lines += ["", f"<b>{status_line}</b>"]
    return "\n".join(lines)


def booking_keyboard(booking: Booking) -> InlineKeyboardMarkup | None:
    def btn(text: str, action: str) -> InlineKeyboardButton:
        return InlineKeyboardButton(text=text, callback_data=BookingCb(action=action, id=booking.id).pack())

    if booking.status == BookingStatus.PENDING:
        return InlineKeyboardMarkup(inline_keyboard=[[btn("✅ Подтвердить", "c"), btn("❌ Отклонить", "r")]])
    if booking.status == BookingStatus.CONFIRMED:
        return InlineKeyboardMarkup(inline_keyboard=[[btn("🏁 Выполнено", "d"), btn("🚫 Отменить", "x")]])
    return None


def _booking_rows(bookings: list[Booking], tz: ZoneInfo) -> str:
    rows = []
    for b in bookings:
        s, f = b.start_time.astimezone(tz), b.end_time.astimezone(tz)
        rows.append(
            f"{STATUS_ICON[b.status]} <b>{s:%H:%M}–{f:%H:%M}</b> · {e(b.service.name)}\n"
            f"    🚗 {e(b.car_brand_model)}"
            + (f" ({e(b.car_plate)})" if b.car_plate else "")
            + f"\n    👤 {e(b.client_name)} {e(format_phone(b.client_phone))} · {e(b.work_bay.name)}"
        )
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
    """Тонкая обёртка над Bot. Если токен не задан, bot=None и всё превращается в no-op с логом."""

    def __init__(self) -> None:
        self.bot: Bot | None = None

    async def notify_new_booking(self, booking_id: uuid.UUID) -> None:
        """Фоновая задача после создания записи. Никогда не бросает исключений."""
        try:
            if self.bot is None:
                log.info("Telegram disabled: booking %s created without notification", booking_id)
                return
            async with database.SessionLocal() as session:
                booking = await booking_service.get_booking(session, booking_id)
                chat_id = booking.organization.telegram_chat_id
                if chat_id is None:
                    log.warning(
                        "Org %s has no Telegram chat linked: booking %s not announced",
                        booking.organization.slug, booking_id,
                    )
                    return
                msg = await self.bot.send_message(
                    chat_id,
                    render_booking_message(booking),
                    reply_markup=booking_keyboard(booking),
                    link_preview_options=LinkPreviewOptions(is_disabled=True),
                )
                booking.tg_message_id = msg.message_id
                await session.commit()
        except TelegramAPIError:
            log.exception("Telegram API error while notifying about booking %s", booking_id)
        except Exception:
            log.exception("Unexpected error while notifying about booking %s", booking_id)

    async def refresh_booking_message(self, booking_id: uuid.UUID) -> None:
        """Обновляет текст/кнопки исходного сообщения (например, после авто-истечения pending)."""
        try:
            if self.bot is None:
                return
            async with database.SessionLocal() as session:
                booking = await booking_service.get_booking(session, booking_id)
                chat_id = booking.organization.telegram_chat_id
                if chat_id is None or booking.tg_message_id is None:
                    return
                await self.bot.edit_message_text(
                    render_booking_message(booking),
                    chat_id=chat_id,
                    message_id=booking.tg_message_id,
                    reply_markup=booking_keyboard(booking),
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
                await self.bot.send_message(
                    chat_id,
                    f"🚫 <b>Клиент отменил запись</b>\n"
                    f"{e(booking.client_name)} ({e(format_phone(booking.client_phone))})\n"
                    f"{e(booking.service.name)}, {format_when(booking.start_time, booking.end_time, tz)}\n"
                    f"Пост: {e(booking.work_bay.name)} освобождён",
                    reply_to_message_id=booking.tg_message_id,
                    allow_sending_without_reply=True,
                    link_preview_options=LinkPreviewOptions(is_disabled=True),
                )
        except Exception:
            log.exception("Cannot notify about client cancellation of booking %s", booking_id)


telegram = TelegramService()
