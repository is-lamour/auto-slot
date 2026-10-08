"""Схемы Superadmin API: заведение нового СТО без консольного seed."""

import re
import uuid
from datetime import datetime

from typing import Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.phone import normalize_phone
from app.core.regions import ALLOWED_TIMEZONES, Currency, region_for_phone
from app.core.slug import SLUG_MAX, SLUG_MIN, check_slug_format
from app.schemas.admin_config import PartialUpdate


def _squash(v: object) -> object:
    return re.sub(r"\s+", " ", v).strip() if isinstance(v, str) else v


class SuperadminLogin(BaseModel):
    """Веб-вход: ключ SUPERADMIN_API_KEY из формы /superadmin/login."""

    key: str = Field(min_length=1, max_length=512)


class OrganizationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=2, max_length=200)
    slug: str = Field(
        min_length=SLUG_MIN, max_length=SLUG_MAX, description="Адрес страницы записи /b/<slug>: a-z, 0-9, дефис"
    )
    phone: str
    address: str = Field(min_length=3, max_length=300)
    city: str = Field(min_length=2, max_length=80)
    currency: Currency | None = Field(default=None, description="Не указана — по коду страны телефона")
    timezone: str | None = Field(default=None, description="Не указан — по коду страны телефона")

    _clean = field_validator("name", "address", "city", mode="before")(_squash)

    @field_validator("slug", mode="before")
    @classmethod
    def _slug_lower(cls, v: object) -> object:
        return v.strip().lower() if isinstance(v, str) else v

    _slug_format = field_validator("slug")(check_slug_format)

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str) -> str:
        return normalize_phone(v)

    @field_validator("timezone")
    @classmethod
    def _timezone(cls, v: str | None) -> str | None:
        if v is not None and v not in ALLOWED_TIMEZONES:
            raise ValueError("Выберите часовой пояс из списка")
        return v

    @model_validator(mode="after")
    def _regional_defaults(self) -> Self:
        """Валюта и пояс, которые не прислали, берём по коду страны телефона (+7 -> KZT, Asia/Almaty)."""
        currency, timezone = region_for_phone(self.phone)
        if self.currency is None:
            self.currency = currency  # type: ignore[assignment]
        if self.timezone is None:
            self.timezone = timezone
        return self


class OrganizationPatch(PartialUpdate):
    """Правка СТО суперадмином. slug строгий: без trim и приведения регистра — `Admin` и `my slug` это 422."""

    non_nullable = ("name", "slug", "address", "phone", "timezone", "is_active")

    name: str | None = Field(default=None, min_length=2, max_length=200)
    slug: str | None = Field(default=None, description="Новый адрес /b/<slug>; старый перестаёт открываться")
    address: str | None = Field(default=None, min_length=3, max_length=300)
    phone: str | None = None
    timezone: str | None = None
    is_active: bool | None = Field(default=None, description="false — виджет и вход мастера закрыты, данные целы")

    _clean = field_validator("name", "address", mode="before")(_squash)

    @field_validator("slug")
    @classmethod
    def _slug_format(cls, v: str | None) -> str | None:
        return check_slug_format(v) if v is not None else v

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str | None) -> str | None:
        return normalize_phone(v) if v is not None else v

    @field_validator("timezone")
    @classmethod
    def _timezone(cls, v: str | None) -> str | None:
        if v is not None and v not in ALLOWED_TIMEZONES:
            raise ValueError("Выберите часовой пояс из списка")
        return v

    @model_validator(mode="after")
    def _not_empty(self) -> Self:
        if not self.model_fields_set:
            raise ValueError("Укажите хотя бы одно поле для изменения")
        return self


class OrganizationListItem(BaseModel):
    """Строка таблицы «Все СТО». Токен привязки сюда не попадает: ссылки запрашиваются по одному СТО."""

    id: uuid.UUID
    name: str
    slug: str
    phone: str
    address: str
    city: str
    timezone: str
    is_active: bool = Field(description="false — СТО отключено: виджет и вход мастера закрыты")
    telegram_linked: bool = Field(description="Бот привязан к чату (группе или личке)")
    created_at: datetime


class OrganizationUpdated(OrganizationListItem):
    booking_url: str = Field(description="Страница записи с актуальным slug")


class OrganizationLinks(BaseModel):
    name: str
    slug: str
    telegram_linked: bool = Field(description="Если true, новая привязка заменит текущий чат")
    booking_url: str
    bind_url: str | None = Field(description="Привязка личного чата; null без TELEGRAM_BOT_USERNAME")
    bind_group_url: str | None = Field(description="Привязка группы; null без TELEGRAM_BOT_USERNAME")


class OrganizationLoginLink(BaseModel):
    login_url: str = Field(description="Одноразовая ссылка входа в админку СТО (как из команды /login в боте)")
    expires_in_minutes: int


class OrganizationCreated(BaseModel):
    id: uuid.UUID
    name: str
    slug: str
    booking_url: str = Field(description="Страница записи для клиентов")
    bind_token: str
    bind_url: str | None = Field(
        description="https://t.me/<bot>?start=<bind_token> — привязка личного чата; null, если не задан TELEGRAM_BOT_USERNAME"
    )
    bind_group_url: str | None = Field(
        description="https://t.me/<bot>?startgroup=<bind_token> — привязка группы (Telegram предложит выбрать группу)"
    )
