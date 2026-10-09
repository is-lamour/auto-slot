"""ASGI-middleware: request_id на каждый запрос и последний рубеж для необработанных исключений.

Обычные ошибки (DomainError, HTTPException, 422 валидатора) до него не доходят — их превращают в ответы
обработчики FastAPI. Сюда попадает только то, чего никто не ждал: такой запрос получает JSON-ответ 500
с request_id, в лог уходит одна запись с трассировкой, в технический чат Telegram — алерт.
"""

import json
import logging
import re
import uuid

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.config import get_settings
from app.core.logging import request_id_var

log = logging.getLogger("autoslot.errors")

REQUEST_ID_HEADER = "X-Request-Id"
INTERNAL_ERROR_CODE = "internal_error"
INTERNAL_ERROR_MESSAGE = "Внутренняя ошибка сервера. Мы уже знаем о ней, попробуйте чуть позже"

_VALID_REQUEST_ID = re.compile(r"[A-Za-z0-9-]{8,64}")


def _incoming_request_id(scope: Scope) -> str | None:
    """Идентификатор от прокси. Доверяем ему только за Caddy: тот сам выставляет заголовок на каждый запрос."""
    if not get_settings().trust_proxy:
        return None
    for name, value in scope.get("headers", ()):
        if name == b"x-request-id":
            candidate = value.decode("latin-1")
            return candidate if _VALID_REQUEST_ID.fullmatch(candidate) else None
    return None


class RequestContextMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        request_id = _incoming_request_id(scope) or uuid.uuid4().hex
        scope.setdefault("state", {})["request_id"] = request_id
        started = False

        async def send_with_id(message: Message) -> None:
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
                MutableHeaders(scope=message)[REQUEST_ID_HEADER] = request_id
            await send(message)

        token = request_id_var.set(request_id)
        try:
            await self.app(scope, receive, send_with_id)
        except Exception as exc:
            # Импорт здесь: alert_service тянет бота, а middleware подключается при создании приложения
            from app.services import alert_service

            method, path = scope.get("method", "?"), scope.get("path", "?")
            log.exception(
                "Unhandled error: %s %s", method, alert_service.mask_path(path),
                extra={"request_id": request_id, "method": method, "status": 500},
            )
            alert_service.alert_error(
                "ошибка 500", exc, where=f"{method} {alert_service.mask_path(path)}", request_id=request_id
            )
            if started:
                # Ответ уже начат — корректный 500 не отправить; соединение оборвёт сервер
                raise
            body = json.dumps(
                {"detail": INTERNAL_ERROR_MESSAGE, "code": INTERNAL_ERROR_CODE, "request_id": request_id},
                ensure_ascii=False,
            ).encode()
            await send(
                {
                    "type": "http.response.start",
                    "status": 500,
                    "headers": [
                        (b"content-type", b"application/json"),
                        (b"content-length", str(len(body)).encode()),
                        (REQUEST_ID_HEADER.lower().encode(), request_id.encode()),
                    ],
                }
            )
            await send({"type": "http.response.body", "body": body})
        finally:
            request_id_var.reset(token)
