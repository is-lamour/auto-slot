"""Часы предметной области: записи, слоты, расписание, демо-данные.

В dev и для записи демо-видео (frontend/playwright.video.config.ts) время можно остановить: DEV_FIXED_NOW
(ISO 8601 с часовым поясом). Тогда сервер считает слоты и «сегодня» от того же момента, что и браузер с
page.clock.setFixedTime. В prod настройка запрещена валидатором (core/config.py).

Вход, JWT, токены ссылок и сроки приглашений идут по настоящему времени (datetime.now в core/security.py и
services/auth_service.py): подпись и срок токена проверяет PyJWT по реальным часам. created_at записей ставит
сама БД (server_default now()), его эти часы тоже не трогают.
"""

from datetime import UTC, datetime

from app.core.config import get_settings


def now_utc() -> datetime:
    fixed = get_settings().dev_fixed_now
    return fixed.astimezone(UTC) if fixed is not None else datetime.now(UTC)
