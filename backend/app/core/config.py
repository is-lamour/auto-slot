from datetime import datetime
from functools import lru_cache
from typing import Literal
from urllib.parse import urlparse

from pydantic import SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Ключ суперадмина для локальной разработки (32 символа). Действует только при APP_ENV=dev,
# ALLOW_DEV_SUPERADMIN=true и ADMIN_BASE_URL на localhost
DEV_SUPERADMIN_KEY = "dev-superadmin-secret-key-123456"
LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", env_ignore_empty=True)

    app_env: Literal["dev", "prod"] = "dev"
    database_url: str = "postgresql+asyncpg://autoslot:autoslot@localhost:5432/autoslot"
    cors_origins: list[str] = ["http://localhost:5173"]

    # --- Telegram ---------------------------------------------------------
    telegram_bot_token: SecretStr | None = None
    # polling — для локальной разработки, webhook — для прода (нужен публичный HTTPS)
    telegram_mode: Literal["polling", "webhook"] = "polling"
    telegram_webhook_base_url: str | None = None  # https://example.kz
    telegram_webhook_secret: SecretStr | None = None
    telegram_bot_username: str | None = None  # для deep-link t.me/<username>?start=<token>

    # --- Админка: вход по magic-ссылке из Telegram --------------------------
    # Подпись JWT. В prod обязателен; в dev без него берётся случайный ключ на процесс.
    jwt_secret: SecretStr | None = None
    # 30 дней: мастер не должен каждый день ходить в бота за ссылкой. Доступ отзывается отвязкой чата
    admin_session_hours: int = 720
    admin_magic_link_ttl_minutes: int = 10
    # Откуда открывается фронтенд админки: ссылка в боте = <admin_base_url>/admin/auth?token=...
    admin_base_url: str = "http://localhost:5173"

    # --- Вход по паролю и приглашения -----------------------------------------
    invite_ttl_hours: int = 48
    # Сессия «вход как владелец/СТО» из суперадминки: короткая, живёт только во вкладке браузера
    impersonation_session_hours: int = 4
    # --- Публичный вход в демо-кабинеты с лендинга (POST /public/demo-login) ---------------
    # Выключено по умолчанию: вход без пароля в реальное СТО включается осознанно (локально — start-dev.ps1,
    # на проде — .env). Пользователей создаёт только сид (--profile demo), эндпоинт их не создаёт.
    demo_login_enabled: bool = False
    demo_org_slug: str = "test-sto"
    demo_session_hours: int = 2
    demo_link_ttl_minutes: int = 2
    # Стоимость bcrypt. В тестах понижается (BCRYPT_ROUNDS=4), в проде оставить 12
    bcrypt_rounds: int = 12

    # --- Superadmin API (создание СТО): Bearer-ключ; не задан — эндпоинты отвечают 404 ----
    # (в dev с ALLOW_DEV_SUPERADMIN=true без ключа подставляется DEV_SUPERADMIN_KEY, см. effective_superadmin_key)
    superadmin_api_key: SecretStr | None = None
    # Явное разрешение известного dev-ключа. По умолчанию выключено: забытый env не открывает суперадминку
    allow_dev_superadmin: bool = False
    # Веб-вход /superadmin/login меняет ключ на httpOnly-cookie с сессией на столько дней.
    # Сессии гасит смена SUPERADMIN_API_KEY (или JWT_SECRET)
    superadmin_session_days: int = 7

    # --- Бизнес-правила ---------------------------------------------------
    booking_horizon_days: int = 60

    # --- Защита публичных эндпоинтов --------------------------------------
    rate_limit_enabled: bool = True
    # Доверять X-Forwarded-For (включать только за Nginx/Caddy)
    trust_proxy: bool = False
    # Суточный лимит записей из виджета на одно СТО (по БД). Суточного лимита по IP нет:
    # у мобильных операторов за одним адресом сидят тысячи абонентов
    booking_daily_limit_per_org: int = 80

    # --- Логи и алерты ---------------------------------------------------
    # json — одна JSON-строка на событие (prod), text — обычный текст (dev). Не задано — по APP_ENV
    log_format: Literal["json", "text"] | None = None
    # Технический чат Telegram для алертов (ошибки 500, сбой воркера, сбой бэкапа). Пусто — только логи.
    # Бот должен иметь право писать в этот чат: в личке ему нажали Start, в группу его добавили
    alert_telegram_chat_id: int | None = None

    # --- Фоновые задачи ---------------------------------------------------
    expiry_worker_enabled: bool = True
    expiry_interval_seconds: int = 60

    # --- Остановленные часы (только dev: запись демо-видео, ручная проверка) -----------------------
    # DEV_FIXED_NOW=2026-11-03T10:00:00+05:00 — записи, слоты и «сегодня» считаются от этого момента (core/clock.py).
    # Обязательно с часовым поясом. В prod запрещено: остановленное время сломало бы живые записи
    dev_fixed_now: datetime | None = None

    @model_validator(mode="after")
    def _require_jwt_secret_in_prod(self) -> "Settings":
        if self.app_env == "prod" and (self.jwt_secret is None or len(self.jwt_secret.get_secret_value()) < 32):
            raise ValueError("В prod обязателен JWT_SECRET длиной не менее 32 символов")
        if self.superadmin_api_key is not None and len(self.superadmin_api_key.get_secret_value()) < 32:
            raise ValueError("SUPERADMIN_API_KEY должен быть не короче 32 символов")
        if self.dev_fixed_now is not None:
            if self.app_env == "prod":
                raise ValueError("DEV_FIXED_NOW запрещён в prod: время записей и слотов должно идти по настоящим часам")
            if self.dev_fixed_now.tzinfo is None:
                raise ValueError("DEV_FIXED_NOW нужен с часовым поясом, например 2026-11-03T10:00:00+05:00")
        return self

    @property
    def effective_superadmin_key(self) -> SecretStr | None:
        """Явный ключ; без него — известный dev-ключ, но только в dev, только с явным флагом
        ALLOW_DEV_SUPERADMIN=true и только когда сайт открывается с localhost.

        Значения по умолчанию (APP_ENV=dev, ADMIN_BASE_URL на localhost) совпадают с «ничего не настроили»,
        поэтому одних их мало: забытый env на публичном сервере не должен открывать суперадминку
        по известной строке. В prod флаг игнорируется.
        """
        if self.superadmin_api_key is not None:
            return self.superadmin_api_key
        if (
            self.app_env == "dev"
            and self.allow_dev_superadmin
            and (urlparse(self.admin_base_url).hostname or "") in LOCAL_HOSTS
        ):
            return SecretStr(DEV_SUPERADMIN_KEY)
        return None

    @property
    def effective_log_format(self) -> str:
        return self.log_format or ("json" if self.app_env == "prod" else "text")

    @property
    def telegram_enabled(self) -> bool:
        return self.telegram_bot_token is not None


@lru_cache
def get_settings() -> Settings:
    return Settings()
