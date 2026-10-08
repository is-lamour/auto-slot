from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.core.config import get_settings

router = APIRouter(tags=["public"])


class PublicConfig(BaseModel):
    telegram_bot_username: str | None = Field(
        description="Имя бота для кнопки «Открыть Telegram-бота» на странице входа мастера; null — не задано"
    )


@router.get("/public-config", response_model=PublicConfig, summary="Несекретные настройки для фронтенда")
async def public_config() -> PublicConfig:
    return PublicConfig(telegram_bot_username=get_settings().telegram_bot_username)
