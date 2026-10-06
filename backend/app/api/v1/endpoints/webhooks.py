import hmac

from aiogram.types import Update
from fastapi import APIRouter, Header, HTTPException, Request

from app.bot.setup import dp
from app.core.config import get_settings
from app.services.telegram_service import telegram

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

    update = Update.model_validate(await request.json(), context={"bot": telegram.bot})
    await dp.feed_update(telegram.bot, update)
    return {"ok": True}
