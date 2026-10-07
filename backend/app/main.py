import asyncio
import contextlib
import logging
from collections.abc import AsyncIterator

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.api.v1.router import api_router
from app.bot.setup import create_bot, dp, register_commands
from app.core import database
from app.core.config import get_settings
from app.core.errors import DomainError
from app.services import booking_service
from app.services.telegram_service import telegram

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("autoslot")


async def _expiry_worker(interval: int) -> None:
    """Раз в interval секунд закрывает просроченные pending-записи и обновляет сообщения в Telegram."""
    while True:
        try:
            async with database.SessionLocal() as session:
                expired = await booking_service.expire_pending(session)
                await session.commit()
                ids = [b.id for b in expired]
            for booking_id in ids:
                await telegram.refresh_booking_message(booking_id)
            if ids:
                log.info("Expired %d pending booking(s)", len(ids))
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("Expiry worker iteration failed")
        await asyncio.sleep(interval)


async def _start_telegram(app: FastAPI) -> None:
    settings = get_settings()
    if not settings.telegram_enabled:
        log.warning("TELEGRAM_BOT_TOKEN не задан — уведомления отключены")
        return

    bot = create_bot(settings.telegram_bot_token.get_secret_value())  # type: ignore[union-attr]
    telegram.bot = bot
    allowed = dp.resolve_used_update_types()
    await register_commands(bot)

    if settings.telegram_mode == "webhook":
        if not (settings.telegram_webhook_base_url and settings.telegram_webhook_secret):
            raise RuntimeError(
                "TELEGRAM_MODE=webhook требует TELEGRAM_WEBHOOK_BASE_URL и TELEGRAM_WEBHOOK_SECRET"
            )
        url = f"{settings.telegram_webhook_base_url.rstrip('/')}/api/v1/webhooks/telegram"
        await bot.set_webhook(
            url,
            secret_token=settings.telegram_webhook_secret.get_secret_value(),
            allowed_updates=allowed,
        )
        log.info("Telegram webhook set: %s", url)
    else:
        await bot.delete_webhook()
        app.state.polling_task = asyncio.create_task(
            dp.start_polling(bot, handle_signals=False, allowed_updates=allowed)
        )
        log.info("Telegram long-polling started")


async def _stop_telegram(app: FastAPI) -> None:
    task: asyncio.Task | None = getattr(app.state, "polling_task", None)
    if task is not None:
        with contextlib.suppress(Exception):
            await dp.stop_polling()
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await task
    if telegram.bot is not None:
        await telegram.bot.session.close()
        telegram.bot = None



@contextlib.asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    try:
        await _start_telegram(app)
    except Exception:
        # Бот не должен ронять API: запись клиентов важнее уведомлений
        log.exception("Не удалось запустить Telegram-бота — API работает без уведомлений")
        await _stop_telegram(app)  # закрыть HTTP-сессию бота и обнулить telegram.bot

    expiry_task = None
    if settings.expiry_worker_enabled:
        expiry_task = asyncio.create_task(_expiry_worker(settings.expiry_interval_seconds))
    try:
        yield
    finally:
        if expiry_task is not None:
            expiry_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await expiry_task
        await _stop_telegram(app)
        await database.engine.dispose()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="AutoSlot KZ API", version="0.1.0", lifespan=lifespan)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["*"],
    )

    @app.exception_handler(DomainError)
    async def domain_error_handler(_: Request, exc: DomainError) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.message, "code": exc.code})

    @app.get("/health", tags=["system"])
    async def health() -> dict[str, str]:
        async with database.SessionLocal() as session:
            await session.execute(text("SELECT 1"))
        return {"status": "ok"}

    app.include_router(api_router, prefix="/api/v1")
    return app


app = create_app()
