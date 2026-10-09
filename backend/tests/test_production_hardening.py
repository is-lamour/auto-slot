"""Подготовка к проду: bcrypt вне event loop, ответ 500 с request_id, JSON-логи, алерты в Telegram,
вебхук, который не зацикливает Telegram на сбойном апдейте."""

import asyncio
import json
import logging
import threading
import time

import pytest
from pydantic import SecretStr

from app.api.v1.endpoints import webhooks
from app.core import database, security
from app.core.config import Settings, get_settings
from app.core.logging import JsonFormatter, request_id_var, setup_logging
from app.core.request_context import INTERNAL_ERROR_CODE, REQUEST_ID_HEADER
from app.models import UserRole
from app.services import alert_service
from tests.factories import PASSWORD, make_user, make_world

ALERT_CHAT = -1001234567890
HEALTH = "/health"
WEBHOOK = "/api/v1/webhooks/telegram"
SECRET_HEADERS = {"X-Telegram-Bot-Api-Secret-Token": "s3cret"}
CLIENT_PHONE = "+77011234567"


@pytest.fixture(autouse=True)
def clean_alerts():
    alert_service.reset()
    yield
    alert_service.reset()


@pytest.fixture
def alerts_on(monkeypatch, fake_bot):
    monkeypatch.setattr(get_settings(), "alert_telegram_chat_id", ALERT_CHAT)
    return fake_bot


@pytest.fixture
def broken_health(monkeypatch):
    """Необработанное исключение внутри запроса; в его тексте — телефон клиента, как в ошибках БД."""

    def boom():
        raise RuntimeError(f"db exploded, params: {CLIENT_PHONE}")

    monkeypatch.setattr(database, "SessionLocal", boom)


@pytest.fixture
def webhook_mode(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "telegram_mode", "webhook")
    monkeypatch.setattr(s, "telegram_webhook_secret", SecretStr("s3cret"))


# ───────────────────────── bcrypt вне event loop ─────────────────────────


async def test_password_check_does_not_block_event_loop(monkeypatch):
    def slow_verify(password: str, password_hash: str) -> bool:
        time.sleep(0.3)  # как настоящий bcrypt: занятый поток, а не await
        return True

    monkeypatch.setattr(security, "verify_password", slow_verify)
    ticks = 0

    async def ticker() -> None:
        nonlocal ticks
        while True:
            await asyncio.sleep(0.01)
            ticks += 1

    task = asyncio.create_task(ticker())
    try:
        assert await security.verify_password_async("secret", "hash") is True
    finally:
        task.cancel()
    # Будь проверка в самом event loop, тикер не успел бы сработать ни разу
    assert ticks >= 5


async def test_password_hashing_concurrency_is_capped(monkeypatch):
    lock = threading.Lock()
    running = peak = 0

    def slow_hash(password: str) -> str:
        nonlocal running, peak
        with lock:
            running += 1
            peak = max(peak, running)
        time.sleep(0.05)
        with lock:
            running -= 1
        return "hash"

    monkeypatch.setattr(security, "hash_password", slow_hash)
    results = await asyncio.gather(*(security.hash_password_async("x") for _ in range(12)))
    assert results == ["hash"] * 12
    assert peak == security.PASSWORD_HASH_CONCURRENCY


async def test_async_helpers_agree_with_bcrypt():
    hashed = await security.hash_password_async(PASSWORD)
    assert hashed.startswith("$2") and security.verify_password(PASSWORD, hashed)
    assert await security.verify_password_async(PASSWORD, hashed) is True
    assert await security.verify_password_async("wrong-password", hashed) is False
    assert await security.verify_password_async(PASSWORD, "not-a-hash") is False


async def test_health_answers_while_login_is_hashing(client, session, monkeypatch):
    w = await make_world(session)
    await make_user(session, role=UserRole.MANAGER, org=w.org, phone="+77021112233")
    real_verify = security.verify_password

    def slow_verify(password: str, password_hash: str) -> bool:
        time.sleep(0.4)
        return real_verify(password, password_hash)

    monkeypatch.setattr(security, "verify_password", slow_verify)
    login = asyncio.create_task(
        client.post("/api/v1/admin/auth/login", json={"phone": "+77021112233", "password": PASSWORD})
    )
    await asyncio.sleep(0.05)  # вход уже ушёл в поток с хэшем
    started = time.monotonic()
    assert (await client.get(HEALTH)).status_code == 200
    assert time.monotonic() - started < 0.3
    assert not login.done()
    assert (await login).status_code == 200


# ───────────────────────── 500, request_id, логи ─────────────────────────


async def test_every_response_carries_request_id(client):
    first, second = await client.get(HEALTH), await client.get(HEALTH)
    assert len(first.headers[REQUEST_ID_HEADER]) == 32
    assert first.headers[REQUEST_ID_HEADER] != second.headers[REQUEST_ID_HEADER]
    # и у ответов с ошибкой из обычных обработчиков FastAPI
    assert REQUEST_ID_HEADER in (await client.get("/api/v1/public/no-such-sto")).headers


async def test_request_id_from_proxy_is_trusted_only_behind_proxy(client, monkeypatch):
    given = "0d6f2c1e-8a41-4f0a-9c55-2b1f3e7a9d10"
    assert (await client.get(HEALTH, headers={REQUEST_ID_HEADER: given})).headers[REQUEST_ID_HEADER] != given

    monkeypatch.setattr(get_settings(), "trust_proxy", True)
    assert (await client.get(HEALTH, headers={REQUEST_ID_HEADER: given})).headers[REQUEST_ID_HEADER] == given
    # мусор в заголовке (перевод строки в лог, слишком длинное значение) не принимаем даже от прокси
    for bad in ("short", "x" * 65, "bad id with spaces"):
        got = (await client.get(HEALTH, headers={REQUEST_ID_HEADER: bad})).headers[REQUEST_ID_HEADER]
        assert got != bad and len(got) == 32


async def test_unhandled_error_returns_json_500_with_request_id(client, broken_health, caplog):
    with caplog.at_level(logging.ERROR, logger="autoslot.errors"):
        r = await client.get(HEALTH)

    assert r.status_code == 500
    assert r.headers["content-type"] == "application/json"
    body = r.json()
    assert body["code"] == INTERNAL_ERROR_CODE and isinstance(body["detail"], str)
    assert body["request_id"] == r.headers[REQUEST_ID_HEADER]
    # наружу — ни текста исключения, ни трассировки
    assert CLIENT_PHONE not in r.text and "RuntimeError" not in r.text

    records = [rec for rec in caplog.records if rec.name == "autoslot.errors"]
    assert len(records) == 1  # одна запись на ошибку, без дублей
    record = records[0]
    assert record.exc_info is not None and record.request_id == body["request_id"]
    entry = json.loads(JsonFormatter().format(record))
    assert entry["request_id"] == body["request_id"] and entry["status"] == 500
    assert "RuntimeError" in entry["exc"] and "Traceback" in entry["exc"]


async def test_500_keeps_cors_headers(client, broken_health):
    origin = get_settings().cors_origins[0]
    r = await client.get(HEALTH, headers={"Origin": origin})
    assert r.status_code == 500 and r.headers["access-control-allow-origin"] == origin


async def test_domain_errors_are_not_treated_as_500(client, alerts_on):
    r = await client.get("/api/v1/public/no-such-sto")
    await alert_service.drain()
    assert r.status_code == 404 and r.json()["code"] == "not_found"
    assert alerts_on.sent == []


def test_json_log_line_is_parseable_and_carries_request_id():
    token = request_id_var.set("req-12345678")
    try:
        try:
            raise ValueError("Ошибка с кириллицей")
        except ValueError:
            record = logging.getLogger("autoslot").makeRecord(
                "autoslot", logging.ERROR, __file__, 1, "Сбой %s", ("записи",), exc_info=__import__("sys").exc_info()
            )
        line = JsonFormatter().format(record)
    finally:
        request_id_var.reset(token)

    assert "\n" not in line  # одна строка на событие, трассировка — внутри поля
    entry = json.loads(line)
    assert entry["level"] == "ERROR" and entry["logger"] == "autoslot" and entry["msg"] == "Сбой записи"
    assert entry["request_id"] == "req-12345678"
    assert entry["ts"].endswith("+00:00") and "ValueError: Ошибка с кириллицей" in entry["exc"]
    assert "Сбой записи" in line  # кириллица не превращается в \uXXXX


def test_setup_logging_does_not_revive_uvicorn_access_log():
    # Регрессия: в prod uvicorn запущен с --no-access-log (у логгера нет обработчиков и propagate=False).
    # Настройка логов не должна вернуть access-строки: в адресах запросов лежат токены талонов клиентов
    access, server = logging.getLogger("uvicorn.access"), logging.getLogger("uvicorn")
    root = logging.getLogger()
    saved = (access.handlers[:], access.propagate, server.handlers[:], server.propagate, root.handlers[:], root.level)
    try:
        access.handlers, access.propagate = [], False
        setup_logging("json")
        assert access.propagate is False and access.hasHandlers() is False
        assert server.propagate is True and server.handlers == []
        assert len(root.handlers) == 1 and isinstance(root.handlers[0].formatter, JsonFormatter)
    finally:
        access.handlers, access.propagate, server.handlers, server.propagate = saved[:4]
        root.handlers[:] = saved[4]
        root.setLevel(saved[5])


def test_log_format_defaults_follow_app_env(monkeypatch):
    for name in ("LOG_FORMAT", "ALERT_TELEGRAM_CHAT_ID"):
        monkeypatch.delenv(name, raising=False)
    assert Settings(_env_file=None).effective_log_format == "text"
    assert Settings(_env_file=None, app_env="prod", jwt_secret="x" * 32).effective_log_format == "json"
    assert Settings(_env_file=None, log_format="json").effective_log_format == "json"
    # пустое значение из .env — алерты выключены, а не ошибка разбора числа
    monkeypatch.setenv("ALERT_TELEGRAM_CHAT_ID", "")
    assert Settings(_env_file=None).alert_telegram_chat_id is None
    monkeypatch.setenv("ALERT_TELEGRAM_CHAT_ID", str(ALERT_CHAT))
    assert Settings(_env_file=None).alert_telegram_chat_id == ALERT_CHAT


# ───────────────────────── алерты ─────────────────────────


async def test_500_sends_one_alert_without_personal_data(client, broken_health, alerts_on):
    r = await client.get(HEALTH)
    await alert_service.drain()

    assert len(alerts_on.sent) == 1
    alert = alerts_on.sent[0]
    assert alert["chat_id"] == ALERT_CHAT
    assert "GET /health" in alert["text"] and "RuntimeError" in alert["text"]
    assert r.json()["request_id"] in alert["text"]
    # место в коде есть, текста исключения (в нём телефон клиента) нет
    assert "main.py" in alert["text"] and CLIENT_PHONE not in alert["text"] and "exploded" not in alert["text"]


async def test_repeated_error_is_deduplicated_and_counted(client, broken_health, alerts_on, monkeypatch):
    clock = [1000.0]
    monkeypatch.setattr(alert_service.time, "monotonic", lambda: clock[0])

    for _ in range(4):
        assert (await client.get(HEALTH)).status_code == 500
    await alert_service.drain()
    assert len(alerts_on.sent) == 1

    clock[0] += alert_service.DEDUP_WINDOW_SECONDS + 1
    await client.get(HEALTH)
    await alert_service.drain()
    assert len(alerts_on.sent) == 2 and "без уведомления: 3" in alerts_on.sent[1]["text"]


async def test_alerts_are_off_without_chat_id(client, broken_health, fake_bot):
    assert (await client.get(HEALTH)).status_code == 500
    await alert_service.drain()
    assert fake_bot.sent == []


async def test_failing_alert_never_breaks_the_response(client, broken_health, alerts_on):
    alerts_on.fail = True
    r = await client.get(HEALTH)
    await alert_service.drain()
    assert r.status_code == 500 and r.json()["code"] == INTERNAL_ERROR_CODE


def test_alert_path_hides_ticket_tokens():
    assert alert_service.mask_path("/api/v1/public/nomad/bookings/AbC-123_x") == "/api/v1/public/nomad/bookings/***"
    assert alert_service.mask_path("/b/nomad/t/AbC-123_x") == "/b/nomad/t/***"
    assert alert_service.mask_path("/api/v1/admin/bays") == "/api/v1/admin/bays"


# ───────────────────────── вебхук Telegram ─────────────────────────


async def test_webhook_answers_200_when_handler_crashes(client, webhook_mode, alerts_on, monkeypatch, caplog):
    async def crash(bot, update):
        raise RuntimeError(f"handler bug {CLIENT_PHONE}")

    monkeypatch.setattr(webhooks.dp, "feed_update", crash)
    with caplog.at_level(logging.ERROR):
        r = await client.post(WEBHOOK, json={"update_id": 77}, headers=SECRET_HEADERS)
    await alert_service.drain()

    # 200, иначе Telegram будет слать этот же апдейт снова
    assert r.status_code == 200 and r.json() == {"ok": True}
    assert "Telegram update 77 failed" in caplog.text
    assert len(alerts_on.sent) == 1 and "апдейта Telegram" in alerts_on.sent[0]["text"]
    assert CLIENT_PHONE not in alerts_on.sent[0]["text"]


@pytest.mark.parametrize("payload", [{"update_id": "not-a-number"}, {"no": "update_id"}, ["a", "list"], "text", None])
async def test_webhook_answers_200_on_malformed_update(client, webhook_mode, fake_bot, payload):
    r = await client.post(WEBHOOK, json=payload, headers=SECRET_HEADERS)
    assert r.status_code == 200 and r.json() == {"ok": True}


async def test_webhook_answers_200_on_non_json_body(client, webhook_mode, fake_bot):
    r = await client.post(WEBHOOK, content=b"\xff not json", headers=SECRET_HEADERS)
    assert r.status_code == 200


async def test_webhook_still_rejects_wrong_secret_and_missing_bot(client, webhook_mode):
    # защита от посторонних и сигнал «бот ещё не поднят» остались прежними
    assert (await client.post(WEBHOOK, json={"update_id": 1})).status_code == 403
    assert (await client.post(WEBHOOK, json={"update_id": 1}, headers=SECRET_HEADERS)).status_code == 503
