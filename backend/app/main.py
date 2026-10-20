import asyncio
import contextlib
import logging
from collections.abc import AsyncIterator

from aiogram import Bot
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.api.v1.router import api_router
from app.bot.setup import create_bot, dp, register_commands
from app.core import database
from app.core.config import get_settings
from app.core.errors import DomainError
from app.core.logging import setup_logging
from app.core.request_context import RequestContextMiddleware
from app.services import alert_service, booking_service, demo_service
from app.services.telegram_service import telegram

setup_logging(get_settings().effective_log_format)
log = logging.getLogger("autoslot")


async def _purge_demo_bookings() -> None:
    """Чистит записи демо-СТО старше 2 часов. Только при включённом демо-входе: на обычных стендах `test-sto` не трогаем."""
    if not get_settings().demo_login_enabled:
        return
    async with database.SessionLocal() as session:
        org = await demo_service.demo_org(session)
        if org is None:
            return
        purged = await demo_service.purge_stale_demo_bookings(session, org)
        await session.commit()
    if purged:
        log.info("Purged %d stale demo booking(s)", purged)


async def _expiry_worker(interval: int) -> None:
    """Раз в interval секунд закрывает просроченные pending-записи и обновляет сообщения в Telegram."""
    while True:
        try:
            # Сначала досылаем недоставленные уведомления: таймер pending стартует с доставки
            delivered = await telegram.retry_undelivered()
            if delivered:
                log.info("Delivered %d delayed booking notification(s)", delivered)
            async with database.SessionLocal() as session:
                expired = await booking_service.expire_pending(session, require_delivery=telegram.bot is not None)
                await session.commit()
                ids = [b.id for b in expired]
            for booking_id in ids:
                await telegram.refresh_booking_message(booking_id)
            if ids:
                log.info("Expired %d pending booking(s)", len(ids))
            await _purge_demo_bookings()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log.exception("Expiry worker iteration failed")
            # Молча стоящий воркер = недосланные уведомления и «вечные» pending-записи
            alert_service.alert_error("сбой фонового воркера", exc)
        await asyncio.sleep(interval)


WEBHOOK_RETRY_DELAYS: tuple[float, ...] = (5, 10, 20, 40, 60)


async def ensure_webhook(
    bot: Bot, url: str, secret: str, allowed_updates: list[str], *, delays: tuple[float, ...] = WEBHOOK_RETRY_DELAYS
) -> None:
    """Ставит вебхук; при сбое повторяет с нарастающей паузой (последняя — бесконечно), пока не получится."""
    attempt = 0
    while True:
        try:
            await bot.set_webhook(url, secret_token=secret, allowed_updates=allowed_updates)
            log.info("Telegram webhook set: %s", url)
            return
        except asyncio.CancelledError:
            raise
        except Exception:
            delay = delays[min(attempt, len(delays) - 1)]
            attempt += 1
            log.warning("Не удалось поставить Telegram webhook (попытка %d), повтор через %s с", attempt, delay, exc_info=True)
            await asyncio.sleep(delay)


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
        # В фоне и с повторами: сбой Telegram/сети на старте не должен оставить бота без вебхука до рестарта.
        # Исходящие уведомления работают сразу — им вебхук не нужен
        app.state.webhook_task = asyncio.create_task(
            ensure_webhook(bot, url, settings.telegram_webhook_secret.get_secret_value(), allowed)
        )
    else:
        await bot.delete_webhook()
        app.state.polling_task = asyncio.create_task(
            dp.start_polling(bot, handle_signals=False, allowed_updates=allowed)
        )
        log.info("Telegram long-polling started")


async def _stop_telegram(app: FastAPI) -> None:
    webhook_task: asyncio.Task | None = getattr(app.state, "webhook_task", None)
    if webhook_task is not None:
        webhook_task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await webhook_task
        app.state.webhook_task = None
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
        await alert_service.drain()  # алерты шлёт бот — дожидаемся их до закрытия его сессии
        await _stop_telegram(app)
        await database.engine.dispose()


def create_app() -> FastAPI:
    settings = get_settings()
    # Swagger/OpenAPI в prod не публикуем: Caddy их тоже закрывает, но backend не должен на него полагаться
    docs = {"docs_url": None, "redoc_url": None, "openapi_url": None} if settings.app_env == "prod" else {}
    app = FastAPI(title="AutoSlot KZ API", version="0.1.0", lifespan=lifespan, **docs)

    # Добавлен раньше CORS = стоит внутри него: ответ 500 тоже получает CORS-заголовки
    app.add_middleware(RequestContextMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["*"],
        # Имя файла выгрузки Excel: без этого браузер не отдаст заголовок скрипту другого origin (VITE_API_URL)
        expose_headers=["Content-Disposition"],
    )

    @app.exception_handler(DomainError)
    async def domain_error_handler(_: Request, exc: DomainError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": exc.message, "code": exc.code},
            headers=getattr(exc, "headers", None),
        )

    @app.get("/health", tags=["system"])
    async def health() -> dict[str, str]:
        async with database.SessionLocal() as session:
            await session.execute(text("SELECT 1"))
        return {"status": "ok"}

    app.include_router(api_router, prefix="/api/v1")
    return app


app = create_app()
