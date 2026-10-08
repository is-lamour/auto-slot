from functools import lru_cache
from typing import Literal
from urllib.parse import urlparse

from pydantic import SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Ключ суперадмина для локальной разработки (32 символа). Действует только при APP_ENV=dev и localhost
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
    admin_session_hours: int = 12
    admin_magic_link_ttl_minutes: int = 10
    # Откуда открывается фронтенд админки: ссылка в боте = <admin_base_url>/admin/auth?token=...
    admin_base_url: str = "http://localhost:5173"

    # --- Superadmin API (создание СТО): Bearer-ключ; не задан — эндпоинты отвечают 404 ----
    # (в dev на localhost без ключа подставляется DEV_SUPERADMIN_KEY, см. effective_superadmin_key)
    superadmin_api_key: SecretStr | None = None

    # --- Бизнес-правила ---------------------------------------------------
    booking_horizon_days: int = 60

    # --- Защита публичных эндпоинтов --------------------------------------
    rate_limit_enabled: bool = True
    # Доверять X-Forwarded-For (включать только за Nginx/Caddy)
    trust_proxy: bool = False
    # Суточные лимиты записей из виджета: с одного IP (в памяти процесса) и на одно СТО (по БД)
    booking_daily_limit_per_ip: int = 15
    booking_daily_limit_per_org: int = 150

    # --- Фоновые задачи ---------------------------------------------------
    expiry_worker_enabled: bool = True
    expiry_interval_seconds: int = 60

    @model_validator(mode="after")
    def _require_jwt_secret_in_prod(self) -> "Settings":
        if self.app_env == "prod" and (self.jwt_secret is None or len(self.jwt_secret.get_secret_value()) < 32):
            raise ValueError("В prod обязателен JWT_SECRET длиной не менее 32 символов")
        if self.superadmin_api_key is not None and len(self.superadmin_api_key.get_secret_value()) < 32:
            raise ValueError("SUPERADMIN_API_KEY должен быть не короче 32 символов")
        return self

    @property
    def effective_superadmin_key(self) -> SecretStr | None:
        """Явный ключ; без него — известный dev-ключ, но только в dev и когда сайт открывается с localhost.

        Забытый APP_ENV=dev на публичном сервере не должен открывать суперадминку по известной строке,
        поэтому второе условие — адрес фронтенда (ADMIN_BASE_URL) не публичный.
        """
        if self.superadmin_api_key is not None:
            return self.superadmin_api_key
        if self.app_env == "dev" and (urlparse(self.admin_base_url).hostname or "") in LOCAL_HOSTS:
            return SecretStr(DEV_SUPERADMIN_KEY)
        return None

    @property
    def telegram_enabled(self) -> bool:
        return self.telegram_bot_token is not None


@lru_cache
def get_settings() -> Settings:
    return Settings()
