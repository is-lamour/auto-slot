import logging

from aiogram import Bot, Dispatcher
from aiogram.client.default import DefaultBotProperties
from aiogram.client.session.aiohttp import AiohttpSession
from aiogram.enums import ParseMode
from aiogram.types import BotCommand

from app.bot.handlers import router

log = logging.getLogger(__name__)

BOT_COMMANDS = [
    BotCommand(command="login", description="Вход в панель управления"),
    BotCommand(command="schedule", description="Расписание: сегодня и завтра"),
]

dp = Dispatcher()
dp.include_router(router)


# Таймаут запроса к Bot API: по умолчанию у aiogram 60 с — столько висела бы каждая отправка при сбое Telegram
REQUEST_TIMEOUT_SECONDS = 10


def create_bot(token: str) -> Bot:
    return Bot(
        token=token,
        session=AiohttpSession(timeout=REQUEST_TIMEOUT_SECONDS),
        default=DefaultBotProperties(parse_mode=ParseMode.HTML),
    )


async def register_commands(bot: Bot) -> None:
    """Меню команд в Telegram; сбой (сеть, лимиты) не должен мешать запуску бота."""
    try:
        await bot.set_my_commands(BOT_COMMANDS)
    except Exception:
        log.warning("Не удалось зарегистрировать команды бота (set_my_commands)", exc_info=True)
