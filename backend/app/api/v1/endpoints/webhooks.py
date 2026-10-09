import hmac
import logging

from aiogram.types import Update
from fastapi import APIRouter, Header, HTTPException, Request

from app.bot.setup import dp
from app.core.config import get_settings
from app.services import alert_service
from app.services.telegram_service import telegram

log = logging.getLogger(__name__)

router = APIRouter(prefix="/webhooks", tags=["webhooks"])


@router.post("/telegram", include_in_schema=False)
async def telegram_webhook(
    request: Request,
    x_telegram_bot_api_secret_token: str | None = Header(default=None),
) -> dict[str, bool]:
    settings = get_settings()
    if settings.telegram_mode != "webhook" or settings.telegram_webhook_secret is None:
        raise HTTPException(status_code=404)
    expected = settings.telegram_webhook_secret.get_secret_value()
    if not hmac.compare_digest(x_telegram_bot_api_secret_token or "", expected):
        raise HTTPException(status_code=403)
    if telegram.bot is None:
        raise HTTPException(status_code=503, detail="Bot is not running")

    # На любой ответ, кроме 2xx, Telegram шлёт тот же апдейт снова и снова, задерживая остальные. Поэтому сбой
    # разбора или обработчика логируем, шлём алерт и всё равно отвечаем 200: один потерянный апдейт (мастер
    # нажмёт кнопку ещё раз) лучше бота, застрявшего на «ядовитом» сообщении
    update_id: object = None
    try:
        payload = await request.json()
        update_id = payload.get("update_id") if isinstance(payload, dict) else None
        update = Update.model_validate(payload, context={"bot": telegram.bot})
        await dp.feed_update(telegram.bot, update)
    except Exception as exc:
        log.exception("Telegram update %s failed and was dropped", update_id)
        alert_service.alert_error(
            "сбой обработки апдейта Telegram", exc, request_id=getattr(request.state, "request_id", None)
        )
    return {"ok": True}
