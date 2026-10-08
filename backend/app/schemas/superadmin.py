"""Схемы Superadmin API: заведение нового СТО без консольного seed."""

import re
import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.phone import normalize_phone

_SLUG = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


class OrganizationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=2, max_length=200)
    slug: str = Field(min_length=3, max_length=80, description="Адрес страницы записи /b/<slug>: a-z, 0-9, дефис")
    phone: str
    address: str = Field(min_length=3, max_length=300)
    city: str = Field(min_length=2, max_length=80)

    @field_validator("name", "address", "city", mode="before")
    @classmethod
    def _clean(cls, v: object) -> object:
        return re.sub(r"\s+", " ", v).strip() if isinstance(v, str) else v

    @field_validator("slug", mode="before")
    @classmethod
    def _slug_lower(cls, v: object) -> object:
        return v.strip().lower() if isinstance(v, str) else v

    @field_validator("slug")
    @classmethod
    def _slug_format(cls, v: str) -> str:
        if not _SLUG.match(v):
            raise ValueError("slug: только латиница a-z, цифры и одиночные дефисы между ними")
        return v

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str) -> str:
        return normalize_phone(v)


class OrganizationListItem(BaseModel):
    """Строка таблицы «Все СТО». Токен привязки сюда не попадает: ссылки запрашиваются по одному СТО."""

    id: uuid.UUID
    name: str
    slug: str
    phone: str
    city: str
    telegram_linked: bool = Field(description="Бот привязан к чату (группе или личке)")
    created_at: datetime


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
