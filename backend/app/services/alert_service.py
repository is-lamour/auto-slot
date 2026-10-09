"""Технические алерты в Telegram (ALERT_TELEGRAM_CHAT_ID): необработанные ошибки backend.

Алерт — вспомогательный канал: он никогда не роняет запрос и не ждёт Telegram. В текст не попадают ни тело
запроса, ни сообщение исключения (в ошибках БД там параметры запроса, то есть телефоны клиентов) — только
тип ошибки, место в коде и request_id, по которому в логах сервера лежит полная трассировка.
"""

import asyncio
import html
import logging
import re
import time
import traceback
from pathlib import Path

from app.core.config import get_settings
from app.services.telegram_service import telegram

log = logging.getLogger(__name__)

# Одна и та же ошибка — не чаще раза в 10 минут: сбой БД не должен превращаться в сотни сообщений
DEDUP_WINDOW_SECONDS = 600
_MAX_KEYS = 500
_APP_ROOT = Path(__file__).resolve().parents[1]

# Секреты в адресах: токен талона (/t/<токен>, /bookings/<токен>). Query-строку не передаём вовсе
_SECRET_PATH = re.compile(r"(/t/|/bookings/)[A-Za-z0-9_-]+")

_last_sent: dict[str, float] = {}
_suppressed: dict[str, int] = {}
_tasks: set[asyncio.Task] = set()


def reset() -> None:
    _last_sent.clear()
    _suppressed.clear()


def mask_path(path: str) -> str:
    return _SECRET_PATH.sub(r"\1***", path)


def error_location(exc: BaseException) -> str:
    """Последний кадр трассировки внутри нашего кода: «services/booking_service.py:120 create_booking»."""
    frames = traceback.extract_tb(exc.__traceback__)
    for frame in reversed(frames):
        path = Path(frame.filename)
        if _APP_ROOT in path.parents:
            return f"{path.relative_to(_APP_ROOT).as_posix()}:{frame.lineno} {frame.name}"
    if frames:
        return f"{Path(frames[-1].filename).name}:{frames[-1].lineno} {frames[-1].name}"
    return "?"


def _due(key: str, now: float) -> int | None:
    """None — алерт по этому ключу недавно уходил. Иначе — сколько повторов было приглушено с прошлого раза."""
    last = _last_sent.get(key)
    if last is not None and now - last < DEDUP_WINDOW_SECONDS:
        _suppressed[key] = _suppressed.get(key, 0) + 1
        return None
    if len(_last_sent) >= _MAX_KEYS:
        reset()
    _last_sent[key] = now
    return _suppressed.pop(key, 0)


async def send_alert(text: str, *, dedup_key: str, now: float | None = None) -> bool:
    """Шлёт сообщение в технический чат. False — алерты выключены, бот не запущен, повтор приглушён или сбой."""
    chat_id = get_settings().alert_telegram_chat_id
    bot = telegram.bot
    if chat_id is None or bot is None:
        return False
    skipped = _due(dedup_key, time.monotonic() if now is None else now)
    if skipped is None:
        return False
    if skipped:
        text += f"\n\nПовторов за последние {DEDUP_WINDOW_SECONDS // 60} мин без уведомления: {skipped}"
    try:
        await bot.send_message(chat_id, text, disable_notification=False)
        return True
    except Exception:
        log.warning("Не удалось отправить алерт в Telegram", exc_info=True)
        return False


def format_error(title: str, exc: BaseException, *, where: str | None = None, request_id: str | None = None) -> str:
    lines = [f"🚨 <b>AutoSlot: {html.escape(title)}</b>"]
    if where:
        lines.append(html.escape(where))
    lines.append(f"<code>{html.escape(type(exc).__name__)}</code> в <code>{html.escape(error_location(exc))}</code>")
    if request_id:
        lines.append(f"request_id: <code>{html.escape(request_id)}</code>")
    return "\n".join(lines)


def alert_error(title: str, exc: BaseException, *, where: str | None = None, request_id: str | None = None) -> None:
    """Ставит отправку алерта в фон и сразу возвращает управление. Безопасно вызывать из любого обработчика."""
    try:
        text = format_error(title, exc, where=where, request_id=request_id)
        key = f"{title}|{where}|{type(exc).__name__}|{error_location(exc)}"
        task = asyncio.get_running_loop().create_task(send_alert(text, dedup_key=key))
        _tasks.add(task)
        task.add_done_callback(_tasks.discard)
    except Exception:
        log.warning("Не удалось поставить алерт в очередь", exc_info=True)


async def drain() -> None:
    """Дождаться отправки поставленных алертов (остановка приложения, тесты)."""
    if _tasks:
        await asyncio.gather(*list(_tasks), return_exceptions=True)
