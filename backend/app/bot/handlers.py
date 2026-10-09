import ipaddress
import logging
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

from aiogram import F, Router
from aiogram.exceptions import TelegramAPIError, TelegramBadRequest
from aiogram.filters import Command, CommandObject, CommandStart
from aiogram.types import (
    CallbackQuery,
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    KeyboardButton,
    LinkPreviewOptions,
    Message,
    ReplyKeyboardMarkup,
)

from app.bot.callbacks import ACTION_TO_STATUS, ACTION_TOAST, BookingCb, ScheduleCb
from app.core import database
from app.core.errors import Conflict, Forbidden, InvalidTransition, NotFound, Unauthorized
from app.services import auth_service, booking_service, organization_service
from app.services.telegram_service import (
    booking_keyboard,
    e,
    render_booking_message,
    render_schedule,
    render_today,
    schedule_keyboard,
)

log = logging.getLogger(__name__)
router = Router(name="autoslot")

NOT_LINKED = (
    "Этот чат не привязан ни к одному СТО.\n"
    "Откройте ссылку привязки из панели управления — она выглядит как t.me/…?start=…"
)

# Параметр deep-link t.me/<бот>?start=login (не токен привязки: те — случайные строки)
START_LOGIN = "login"
BTN_LOGIN = "🔑 Вход в админку"
BTN_SCHEDULE = "📅 Расписание"
# Прежняя кнопка: у кого клавиатура ещё старая, она продолжает работать
BTN_TODAY = "📅 Записи на сегодня"


def _reply_keyboard(message: Message) -> ReplyKeyboardMarkup | None:
    """Постоянная клавиатура — только в личном чате (вызывается для уже привязанных чатов)."""
    if message.chat.type != "private":
        return None
    return ReplyKeyboardMarkup(
        keyboard=[[KeyboardButton(text=BTN_LOGIN), KeyboardButton(text=BTN_SCHEDULE)]],
        resize_keyboard=True,
        is_persistent=True,
    )


def _is_public_https(url: str) -> bool:
    """Telegram отклоняет inline-кнопки с localhost/приватными адресами (BUTTON_URL_INVALID)."""
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or not host or host == "localhost" or host.endswith(".local"):
        return False
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return True
    return ip.is_global


@router.message(CommandStart())
async def cmd_start(message: Message, command: CommandObject) -> None:
    token = (command.args or "").strip()
    if not token:
        async with database.SessionLocal() as session:
            org = await organization_service.get_for_chat(session, message.chat.id)
            org_name = org.name if org is not None else None
        if org_name is not None:
            await message.answer(
                f"✅ Бот привязан к СТО <b>{e(org_name)}</b>.\n"
                "Доступные команды: /schedule, /login",
                reply_markup=_reply_keyboard(message),
            )
            return
        await message.answer(
            "👋 Это бот <b>AutoSlot</b>: он присылает новые записи на СТО и даёт подтвердить их одной кнопкой.\n\n"
            + NOT_LINKED
        )
        return

    if token == START_LOGIN:
        # Кнопка «Открыть Telegram-бота» на странице входа ведёт на t.me/<бот>?start=login:
        # мастер сразу получает ссылку входа, команду набирать не нужно
        await cmd_login(message)
        return

    if token.startswith(auth_service.TELEGRAM_LINK_PREFIX):
        # Привязка Telegram к аккаунту сотрудника (ссылка из /admin/profile)
        await _link_account(message, token[len(auth_service.TELEGRAM_LINK_PREFIX):])
        return

    owner_id: int | None = None
    if message.chat.type != "private":
        owner_id, problem = await _group_binder(message)
        if owner_id is None:
            await message.answer(f"⚠️ {problem}")
            return

    async with database.SessionLocal() as session:
        try:
            org = await organization_service.bind_chat(session, token, message.chat.id, owner_id=owner_id)
            await session.commit()
        except NotFound as exc:
            await session.rollback()
            await message.answer(f"⚠️ {e(exc.message)}")
            return

    if owner_id is not None:
        await message.answer(
            f"✅ Группа привязана к СТО <b>{e(org.name)}</b>.\n\n"
            "Сюда будут приходить новые записи, а подтвердить или отклонить их может любой участник группы.\n"
            "Команда /schedule — расписание на сегодня и завтра.\n\n"
            "🔒 Вход в админку — только в личном чате с ботом и только у того, кто привязал группу: "
            "откройте бота лично и отправьте /login.",
        )
        return
    await message.answer(
        f"✅ Чат привязан к СТО <b>{e(org.name)}</b>.\n\n"
        "Сюда будут приходить новые записи с кнопками подтверждения.\n"
        "Команда /schedule — расписание на сегодня и завтра.",
        reply_markup=_reply_keyboard(message),
    )


async def _link_account(message: Message, token: str) -> None:
    """Привязывает Telegram-аккаунт того, кто открыл ссылку, к сотруднику, выпустившему её в кабинете."""
    if message.chat.type != "private" or message.from_user is None:
        await message.answer("🔒 Привязать аккаунт можно только в личном чате с ботом.")
        return
    async with database.SessionLocal() as session:
        try:
            user = await auth_service.consume_link_token(session, token)
            await auth_service.link_telegram(session, user, message.from_user.id)
            await session.commit()
            name = user.full_name
        except Unauthorized:
            await session.rollback()
            await message.answer("⚠️ Ссылка привязки недействительна или устарела. Создайте новую в кабинете.")
            return
        except Conflict as exc:
            await session.rollback()
            await message.answer(f"⚠️ {e(exc.message)}")
            return
    await message.answer(
        f"✅ Telegram привязан к аккаунту <b>{e(name)}</b>.\n"
        "Теперь команда /login выдаёт ссылку входа в ваш кабинет.",
        reply_markup=_reply_keyboard(message),
    )


async def _group_binder(message: Message) -> tuple[int | None, str]:
    """Кто привязывает группу: (user_id, "") или (None, причина отказа).

    Привязать группу может только её администратор: ссылка-токен могла попасть в чужой чат.
    """
    if message.sender_chat is not None or message.from_user is None:
        return None, "Вы пишете от имени группы (анонимный администратор). Отключите анонимность и повторите."
    try:
        member = await message.bot.get_chat_member(message.chat.id, message.from_user.id)  # type: ignore[union-attr]
    except TelegramAPIError:
        log.warning("Cannot check admin rights in chat %s", message.chat.id, exc_info=True)
        return None, "Не удалось проверить ваши права в группе. Попробуйте ещё раз."
    if member.status not in ("creator", "administrator"):
        return None, "Привязать группу к СТО может только её администратор."
    return message.from_user.id, ""


@router.message(F.migrate_to_chat_id)
async def on_group_migrated(message: Message) -> None:
    """Группа стала супергруппой: у неё новый id — переносим привязку."""
    new_id = message.migrate_to_chat_id
    if new_id is None:
        return
    async with database.SessionLocal() as session:
        org = await organization_service.migrate_chat(session, message.chat.id, new_id)
        await session.commit()
    if org is not None:
        log.info("Chat of org %s migrated: %s -> %s", org.slug, message.chat.id, new_id)


@router.message(Command("today"))
@router.message(F.text == BTN_TODAY)
async def cmd_today(message: Message) -> None:
    async with database.SessionLocal() as session:
        org = await organization_service.get_for_chat(session, message.chat.id)
        if org is None:
            await message.answer(NOT_LINKED)
            return
        tz = ZoneInfo(org.timezone)
        now = datetime.now(timezone.utc)
        bookings = await booking_service.list_day_bookings(session, org, now.astimezone(tz).date())
        text = render_today(org.name, bookings, tz, now)
    await message.answer(text, link_preview_options=LinkPreviewOptions(is_disabled=True))


@router.message(Command("schedule"))
@router.message(F.text == BTN_SCHEDULE)
async def cmd_schedule(message: Message) -> None:
    async with database.SessionLocal() as session:
        org = await organization_service.get_for_chat(session, message.chat.id)
    if org is None:
        await message.answer(NOT_LINKED)
        return
    await message.answer("📅 <b>Расписание</b>\nВыберите день:", reply_markup=schedule_keyboard())


@router.callback_query(ScheduleCb.filter())
async def on_schedule(cb: CallbackQuery, callback_data: ScheduleCb) -> None:
    if callback_data.offset not in (0, 1) or not isinstance(cb.message, Message):
        await cb.answer()
        return

    async with database.SessionLocal() as session:
        # Организация определяется по чату, где нажали кнопку: чужие записи недоступны
        org = await organization_service.get_for_chat(session, cb.message.chat.id)
        if org is None:
            await cb.answer("Чат не привязан к СТО", show_alert=True)
            return
        tz = ZoneInfo(org.timezone)
        day = datetime.now(timezone.utc).astimezone(tz).date() + timedelta(days=callback_data.offset)
        bookings = await booking_service.list_day_bookings(session, org, day)
        text = render_schedule(org.name, bookings, tz, day, callback_data.offset)

    try:
        await cb.message.edit_text(
            text,
            reply_markup=schedule_keyboard(callback_data.offset),
            link_preview_options=LinkPreviewOptions(is_disabled=True),
        )
    except TelegramBadRequest as exc:
        if "not modified" not in str(exc):
            raise
    await cb.answer()


@router.message(Command("login"))
@router.message(F.text == BTN_LOGIN)
async def cmd_login(message: Message) -> None:
    # В группе ссылку увидят все участники — вход в админку выдаём только в личке
    if message.chat.type != "private":
        await message.answer(
            "🔒 Вход в админку доступен только в личном чате с ботом и только владельцу, "
            "который привязал группу. Ссылку входа в общий чат бот не отправляет.\n"
            "Откройте бота лично и отправьте /login."
        )
        return

    # id личного чата равен id пользователя Telegram
    telegram_id = message.chat.id
    network_hint = ""
    async with database.SessionLocal() as session:
        # Сотрудник с привязанным Telegram входит в свой кабинет (владелец сети — со всеми филиалами),
        # даже если его личный чат не привязан ни к одному СТО
        user = await auth_service.find_user_by_telegram(session, telegram_id)
        if user is not None:
            if not await auth_service.user_can_login(session, user):
                await message.answer("⛔ Доступ к кабинету отключён. Свяжитесь с владельцем или поддержкой AutoSlot.")
                return
            token, ttl = await auth_service.issue_user_token(session, user)
            await session.commit()
            title = f"Вход в кабинет — {user.full_name}"
        else:
            org = await organization_service.get_for_chat(session, message.chat.id)
            if org is None:
                await message.answer(NOT_LINKED)
                return
            if not org.is_active:
                await message.answer("⛔ Доступ к админке этого СТО отключён. Свяжитесь с поддержкой AutoSlot.")
                return
            token, ttl = await auth_service.issue_magic_token(session, org)
            await session.commit()
            title = f"Вход в админку {org.name}"
            if org.company_id is not None:
                network_hint = (
                    "\n\nВладелец сети? Эта ссылка открывает только этот филиал. Чтобы входить сразу во все, "
                    "привяжите Telegram в кабинете: «Профиль» → «Привязать Telegram»."
                )

    login_url = auth_service.build_login_url(token)
    keyboard = _reply_keyboard(message)
    inline = (
        InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text="Войти в админку", url=login_url)]])
        if _is_public_https(login_url)
        else None
    )
    # У сообщения один reply_markup: inline-кнопка (если есть) или reply-клавиатура
    await message.answer(
        f"🔑 <b>{e(title)}</b>\n\n"
        f"<code>{e(login_url)}</code>\n\n"
        f"Ссылка одноразовая и действует {ttl} мин. Никому её не пересылайте." + network_hint,
        link_preview_options=LinkPreviewOptions(is_disabled=True),
        reply_markup=inline or keyboard,
    )
    if inline is not None and keyboard is not None:
        await message.answer("Кнопки быстрого доступа ниже ⬇️", reply_markup=keyboard)


@router.callback_query(BookingCb.filter())
async def on_booking_action(cb: CallbackQuery, callback_data: BookingCb) -> None:
    target = ACTION_TO_STATUS.get(callback_data.action)
    if target is None or not isinstance(cb.message, Message):
        await cb.answer()
        return

    async with database.SessionLocal() as session:
        try:
            booking = await booking_service.transition_booking(
                session,
                callback_data.id,
                target,
                actor_chat_id=cb.message.chat.id,
                actor_name=cb.from_user.full_name if cb.from_user else None,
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
