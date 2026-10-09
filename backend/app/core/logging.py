"""Логи приложения: в prod — по одной JSON-строке на событие (их разбирает любой сборщик), в dev — обычный текст.

request_id запроса лежит в contextvar и попадает в каждую запись, сделанную во время его обработки:
по нему запись backend сходится со строкой access-лога Caddy и с алертом в Telegram.
"""

import json
import logging
import sys
from contextvars import ContextVar
from datetime import datetime, timezone

request_id_var: ContextVar[str | None] = ContextVar("request_id", default=None)

TEXT_FORMAT = "%(asctime)s %(levelname)s %(name)s: %(message)s"

# Поля LogRecord, которые не являются пользовательскими extra
_STANDARD_ATTRS = frozenset(logging.makeLogRecord({}).__dict__) | {"message", "asctime", "taskName"}


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, object] = {
            "ts": datetime.fromtimestamp(record.created, timezone.utc).isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
        }
        # extra из вызова (например, request_id в обработчике 500) важнее contextvar
        for key, value in record.__dict__.items():
            if key not in _STANDARD_ATTRS and not key.startswith("_"):
                entry[key] = value
        request_id = entry.get("request_id") or request_id_var.get()
        if request_id:
            entry["request_id"] = request_id
        if record.exc_info:
            entry["exc"] = self.formatException(record.exc_info)
        if record.stack_info:
            entry["stack"] = self.formatStack(record.stack_info)
        return json.dumps(entry, ensure_ascii=False, default=str)


def setup_logging(log_format: str) -> None:
    """Один обработчик на корневом логгере; логгеры uvicorn пишут через него же, в том же формате."""
    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(JsonFormatter() if log_format == "json" else logging.Formatter(TEXT_FORMAT))
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(logging.INFO)
    # uvicorn вешает на свой логгер собственный обработчик ещё до импорта приложения: убираем его, записи
    # (старт, остановка, ошибки протокола) идут через корневой. uvicorn.access НЕ трогаем: в prod он выключен
    # флагом --no-access-log (в адресах — токены талонов, запросы пишет Caddy с вырезанными секретами),
    # а включённая передача наверх вернула бы эти строки в лог
    uvicorn_logger = logging.getLogger("uvicorn")
    uvicorn_logger.handlers.clear()
    uvicorn_logger.propagate = True
