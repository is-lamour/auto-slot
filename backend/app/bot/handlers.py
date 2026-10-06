import logging
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from aiogram import Router
from aiogram.exceptions import TelegramBadRequest
from aiogram.filters import Command, CommandObject, CommandStart
from aiogram.types import CallbackQuery, LinkPreviewOptions, Message

from app.bot.callbacks import ACTION_TO_STATUS, ACTION_TOAST, BookingCb
from app.core import database
from app.core.errors import Forbidden, InvalidTransition, NotFound
from app.services import auth_service, booking_service, organization_service
from app.services.telegram_service import (
    booking_keyboard,
    e,
    render_booking_message,
    render_today,
)

log = logging.getLogger(__name__)
router = Router(name="autoslot")

NOT_LINKED = (
    "Этот чат не привязан ни к одному СТО.\n"
    "Откройте ссылку привязки из панели управления — она выглядит как t.me/…?start=…"
)


@router.message(CommandStart())
async def cmd_start(message: Message, command: CommandObject) -> None:
    token = (command.args or "").strip()
    if not token:
        await message.answer(
            "👋 Это бот <b>AutoSlot</b>: он присылает новые записи на СТО и даёт подтвердить их одной кнопкой.\n\n"
            + NOT_LINKED
        )
        return

    async with database.SessionLocal() as session:
        try:
            org = await organization_service.bind_chat(session, token, message.chat.id)
            await session.commit()
        except NotFound as exc:
            await session.rollback()
            await message.answer(f"⚠️ {e(exc.message)}")
            return

    await message.answer(
        f"✅ Чат привязан к СТО <b>{e(org.name)}</b>.\n\n"
        "Сюда будут приходить новые записи с кнопками подтверждения.\n"
        "Команда /today — записи на сегодня."
    )


@router.message(Command("today"))
async def cmd_today(message: Message) -> None:
    async with database.SessionLocal() as session:
        org = await organization_service.get_by_chat_id(session, message.chat.id)
        if org is None:
            await message.answer(NOT_LINKED)
            return
        tz = ZoneInfo(org.timezone)
        now = datetime.now(timezone.utc)
        bookings = await booking_service.list_day_bookings(session, org, now.astimezone(tz).date())
        text = render_today(org.name, bookings, tz, now)
    await message.answer(text, link_preview_options=LinkPreviewOptions(is_disabled=True))


@router.message(Command("login"))
async def cmd_login(message: Message) -> None:
    # В группе ссылку увидят все участники — вход в админку выдаём только в личке
    if message.chat.type != "private":
        await message.answer("🔒 Команда /login работает только в личном чате с ботом.")
        return

    async with database.SessionLocal() as session:
        org = await organization_service.get_by_chat_id(session, message.chat.id)
        if org is None:
            await message.answer(NOT_LINKED)
            return
        token, ttl = await auth_service.issue_magic_token(session, org)
        await session.commit()
        org_name = org.name

    await message.answer(
        f"🔑 <b>Вход в админку {e(org_name)}</b>\n\n"
        f'<a href="{e(auth_service.build_login_url(token))}">Открыть админку</a>\n\n'
        f"Ссылка одноразовая и действует {ttl} мин. Никому её не пересылайте.",
        link_preview_options=LinkPreviewOptions(is_disabled=True),
        protect_content=True,
    )


@router.callback_query(BookingCb.filter())
async def on_booking_action(cb: CallbackQuery, callback_data: BookingCb) -> None:
    target = ACTION_TO_STATUS.get(callback_data.action)
    if target is None or not isinstance(cb.message, Message):
        await cb.answer()
        return

    async with database.SessionLocal() as session:
        try:
            booking = await booking_service.transition_booking(
                session, callback_data.id, target, actor_chat_id=cb.message.chat.id
            )
            await session.commit()
            toast = ACTION_TOAST[target]
        except InvalidTransition:
            # Двойной тап или запись уже обработана (в т.ч. по таймауту) — показываем актуальный статус
            await session.rollback()
            booking = await booking_service.get_booking(session, callback_data.id)
            toast = "Запись уже обработана"
        except Forbidden:
            await session.rollback()
            await cb.answer("Нет доступа к этой записи", show_alert=True)
            return
        except NotFound:
            await session.rollback()
            await cb.answer("Запись не найдена", show_alert=True)
            return
        text = render_booking_message(booking)
        keyboard = booking_keyboard(booking)

    try:
        await cb.message.edit_text(
            text, reply_markup=keyboard, link_preview_options=LinkPreviewOptions(is_disabled=True)
        )
    except TelegramBadRequest as exc:
        if "not modified" not in str(exc):
            raise
    await cb.answer(toast)
