"""Схемы настройки СТО из админки: посты, услуги, организация, расписание."""

import base64
import datetime as dt
import re
import uuid
from typing import Annotated, ClassVar, Literal, Self
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict, Field, PlainSerializer, field_validator, model_validator

from app.core.phone import normalize_phone
from app.core.regions import ALLOWED_TIMEZONES, Currency

# Верхняя граница цены услуги: с запасом на валюты с большими номиналами (сум, драм)
MAX_PRICE = 100_000_000
# Время наружу и внутрь — "HH:MM", как в публичном /slots
HHMM = Annotated[dt.time, PlainSerializer(lambda t: t.strftime("%H:%M"), return_type=str)]
_HEX_COLOR = re.compile(r"^#?([0-9a-fA-F]{6})$")


def _clean(v: object) -> object:
    return re.sub(r"\s+", " ", v).strip() if isinstance(v, str) else v


def _blank_to_none(v: object) -> object:
    return (v.strip() or None) if isinstance(v, str) else v


class PartialUpdate(BaseModel):
    """База для PATCH: поле можно не присылать, но нельзя прислать null там, где колонка NOT NULL."""

    model_config = ConfigDict(extra="forbid")
    non_nullable: ClassVar[tuple[str, ...]] = ()

    @model_validator(mode="after")
    def _no_explicit_null(self) -> Self:
        for name in self.non_nullable:
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} не может быть null")
        return self


# ─────────────────────────────── посты ───────────────────────────────


class BayOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    is_active: bool
    sort_order: int


class BayCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=100)
    sort_order: int | None = Field(default=None, ge=0, le=10_000, description="Не указан — в конец списка")

    _name = field_validator("name", mode="before")(_clean)


class BayUpdate(PartialUpdate):
    non_nullable = ("name", "sort_order", "is_active")

    name: str | None = Field(default=None, min_length=1, max_length=100)
    sort_order: int | None = Field(default=None, ge=0, le=10_000)
    is_active: bool | None = None

    _name = field_validator("name", mode="before")(_clean)


# ─────────────────────────────── услуги ───────────────────────────────


class ServiceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    description: str | None
    price: int
    duration_minutes: int
    is_active: bool


class ServiceCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=1000)
    price: int = Field(ge=0, le=MAX_PRICE, description="В валюте СТО (organizations.currency)")
    duration_minutes: int = Field(ge=5, le=720)
    is_active: bool = True

    _name = field_validator("name", mode="before")(_clean)
    _desc = field_validator("description", mode="before")(_blank_to_none)


class ServiceUpdate(PartialUpdate):
    non_nullable = ("name", "price", "duration_minutes", "is_active")

    name: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=1000)
    price: int | None = Field(default=None, ge=0, le=MAX_PRICE)
    duration_minutes: int | None = Field(default=None, ge=5, le=720)
    is_active: bool | None = None

    _name = field_validator("name", mode="before")(_clean)
    _desc = field_validator("description", mode="before")(_blank_to_none)


# ─────────────────────────────── организация ───────────────────────────────

Radius = Literal["sharp", "soft", "round"]


MAX_IMAGE_BYTES = 400 * 1024  # размер файла после декодирования
# Клиент уменьшает картинку заранее (см. frontend/src/lib/image.ts); SVG не принимаем — в нём может быть скрипт
_DATA_URL = re.compile(r"data:image/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})")
_MAGIC = {
    "png": lambda b: b.startswith(b"\x89PNG\r\n\x1a\n"),
    "jpeg": lambda b: b.startswith(b"\xff\xd8\xff"),
    "webp": lambda b: b[:4] == b"RIFF" and b[8:12] == b"WEBP",
}


def decode_image(value: str) -> tuple[str, bytes] | None:
    """data-URL, сохранённый через _image → (MIME-тип, байты файла); иное значение (https-ссылка) → None."""
    m = _DATA_URL.fullmatch(value)
    if m is None:
        return None
    return f"image/{m.group(1)}", base64.b64decode(m.group(2))


_INSTAGRAM = re.compile(r"[A-Za-z0-9._]{1,30}")
_URL_SCHEME = re.compile(r"^[a-zA-Z][a-zA-Z0-9+.-]*://")


def _opt_phone(v: object) -> object:
    """Доп. телефон: как основной (+7…); пустая строка = очистить."""
    if not isinstance(v, str):
        return v
    return normalize_phone(v) if v.strip() else None


def _whatsapp(v: object) -> object:
    """Любой международный номер (8–15 цифр) -> только цифры для wa.me; пустая строка = очистить."""
    if not isinstance(v, str):
        return v
    if not v.strip():
        return None
    digits = re.sub(r"\D", "", v)
    if len(digits) == 11 and digits[0] == "8":
        digits = "7" + digits[1:]
    if not 8 <= len(digits) <= 15:
        raise ValueError("Укажите номер WhatsApp в международном формате, например +7 701 123 45 67")
    return digits


def _instagram(v: object) -> object:
    """'@name' | 'instagram.com/name/' -> 'name'; пустая строка = очистить."""
    if not isinstance(v, str):
        return v
    v = v.strip()
    if not v:
        return None
    v = re.sub(r"^(?:https?://)?(?:www\.)?instagram\.com/", "", v, flags=re.IGNORECASE)
    v = v.split("?")[0].split("#")[0].strip("/").lstrip("@")
    if not _INSTAGRAM.fullmatch(v):
        raise ValueError("Укажите имя пользователя Instagram: буквы, цифры, точка и подчёркивание")
    return v


def _website(v: object) -> object:
    """Только http(s); без схемы добавляем https://; пустая строка = очистить."""
    if not isinstance(v, str):
        return v
    v = v.strip()
    if not v:
        return None
    if not _URL_SCHEME.match(v):
        v = "https://" + v
    parsed = urlparse(v)
    if (
        parsed.scheme not in ("http", "https")
        or not parsed.hostname
        or "." not in parsed.hostname
        or re.search(r"[\s\"'<>]", v)
        or len(v) > 300
    ):
        raise ValueError("Укажите корректную ссылку на сайт, например https://example.kz")
    return v


def _image(v: object) -> object:
    """https-ссылка (старые данные) или data-URL png/jpeg/webp до 400 КБ. Пустая строка = сброс."""
    if not isinstance(v, str):
        return v
    v = v.strip()
    if not v:
        return None
    # Без пробелов и кавычек: значение попадёт в <img src> публичной страницы
    if re.fullmatch(r"https://[^\s\"'<>]+", v) and len(v) <= 500:
        return v
    m = _DATA_URL.fullmatch(v)
    if m is None:
        raise ValueError("Загрузите картинку PNG, JPEG или WebP")
    try:
        raw = base64.b64decode(m.group(2), validate=True)
    except ValueError as exc:
        raise ValueError("Файл повреждён") from exc
    if len(raw) > MAX_IMAGE_BYTES:
        raise ValueError("Картинка больше 400 КБ")
    if not _MAGIC[m.group(1)](raw):
        raise ValueError("Содержимое файла не совпадает с его форматом")
    return v


def _brand(v: object) -> object:
    if isinstance(v, str):
        m = _HEX_COLOR.match(v.strip())
        if not m:
            raise ValueError("Цвет в формате #RRGGBB")
        return "#" + m.group(1).lower()
    return v


class ThemeOut(BaseModel):
    brand: str | None
    radius: Radius | None
    logo_url: str | None
    banner_url: str | None


class ThemeUpdate(BaseModel):
    """Присланные поля меняются; null сбрасывает значение (виджет возвращается к нейтральному)."""

    model_config = ConfigDict(extra="forbid")

    brand: str | None = None
    radius: Radius | None = None
    logo_url: str | None = None
    banner_url: str | None = None

    _brand_v = field_validator("brand", mode="before")(_brand)
    _image_v = field_validator("logo_url", "banner_url", mode="before")(_image)


class OrganizationOut(BaseModel):
    id: uuid.UUID
    name: str
    slug: str
    phone: str
    address: str
    city: str
    timezone: str
    currency: Currency
    extra_phone: str | None = None
    whatsapp: str | None = None
    instagram: str | None = None
    website: str | None = None
    auto_confirm: bool
    slot_step_minutes: int
    min_lead_minutes: int
    pending_timeout_minutes: int
    pending_timeout_action: Literal["confirm", "reject"]
    theme: ThemeOut


class OrganizationUpdate(PartialUpdate):
    """slug не меняется (публичная ссылка). timezone — только из ALLOWED_TIMEZONES и только пока нет активных
    будущих записей: график хранится в местных часах, а записи в UTC — смена пояса сдвинула бы визиты клиентов."""

    non_nullable = (
        "name", "phone", "address", "city", "timezone", "currency", "auto_confirm", "slot_step_minutes",
        "min_lead_minutes", "pending_timeout_minutes", "pending_timeout_action", "theme",
    )

    name: str | None = Field(default=None, min_length=2, max_length=200)
    phone: str | None = None
    address: str | None = Field(default=None, min_length=2, max_length=300)
    city: str | None = Field(default=None, min_length=2, max_length=80)
    timezone: str | None = None
    currency: Currency | None = None
    # Контакты можно очистить: пустая строка или null
    extra_phone: str | None = None
    whatsapp: str | None = None
    instagram: str | None = None
    website: str | None = None
    auto_confirm: bool | None = None
    slot_step_minutes: int | None = Field(default=None, ge=5, le=240)
    min_lead_minutes: int | None = Field(default=None, ge=0, le=10_080)
    pending_timeout_minutes: int | None = Field(default=None, ge=1, le=1_440)
    pending_timeout_action: Literal["confirm", "reject"] | None = None
    theme: ThemeUpdate | None = None

    _text = field_validator("name", "address", "city", mode="before")(_clean)
    _extra_phone_v = field_validator("extra_phone", mode="before")(_opt_phone)
    _whatsapp_v = field_validator("whatsapp", mode="before")(_whatsapp)
    _instagram_v = field_validator("instagram", mode="before")(_instagram)
    _website_v = field_validator("website", mode="before")(_website)

    @field_validator("timezone")
    @classmethod
    def _timezone(cls, v: str | None) -> str | None:
        if v is not None and v not in ALLOWED_TIMEZONES:
            raise ValueError("Выберите часовой пояс из списка")
        return v

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str | None) -> str | None:
        return normalize_phone(v) if v is not None else v


# ─────────────────────────────── расписание ───────────────────────────────


class TimeWindow(BaseModel):
    start: HHMM
    end: HHMM

    @model_validator(mode="after")
    def _ordered(self) -> Self:
        if self.end <= self.start:
            raise ValueError("Конец окна должен быть позже начала")
        return self


class DaySchedule(BaseModel):
    day_of_week: int = Field(ge=0, le=6, description="0=Пн … 6=Вс")
    is_day_off: bool = False
    windows: list[TimeWindow] = Field(default_factory=list, max_length=6)

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        if self.is_day_off:
            if self.windows:
                raise ValueError("У выходного дня не может быть рабочих окон")
            return self
        if not self.windows:
            raise ValueError("Укажите хотя бы одно рабочее окно или отметьте день как выходной")
        self.windows.sort(key=lambda w: w.start)
        for prev, cur in zip(self.windows, self.windows[1:]):
            if cur.start < prev.end:
                raise ValueError(
                    f"Окна пересекаются: {prev.start:%H:%M}–{prev.end:%H:%M} и {cur.start:%H:%M}–{cur.end:%H:%M}"
                )
        return self


class ScheduleUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    days: list[DaySchedule]

    @model_validator(mode="after")
    def _all_seven_days(self) -> Self:
        if sorted(d.day_of_week for d in self.days) != list(range(7)):
            raise ValueError("Нужны ровно 7 дней: по одной записи на каждый day_of_week от 0 до 6")
        self.days.sort(key=lambda d: d.day_of_week)
        return self


class ExceptionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    date: dt.date
    reason: str | None
    is_day_off: bool
    start_time: HHMM | None
    end_time: HHMM | None


class ExceptionCreate(BaseModel):
    """Выходной (по умолчанию) либо разовая рабочая смена start_time–end_time."""

    model_config = ConfigDict(extra="forbid")

    date: dt.date
    reason: str | None = Field(default=None, max_length=200)
    is_day_off: bool = True
    start_time: HHMM | None = None
    end_time: HHMM | None = None

    @field_validator("reason", mode="before")
    @classmethod
    def _reason(cls, v: object) -> object:
        return (_clean(v) or None) if isinstance(v, str) else v

    @model_validator(mode="after")
    def _shape(self) -> Self:
        if self.is_day_off:
            if self.start_time or self.end_time:
                raise ValueError("У выходного дня не бывает часов работы")
        elif self.start_time is None or self.end_time is None or self.end_time <= self.start_time:
            raise ValueError("Для рабочей смены укажите start_time и end_time (конец позже начала)")
        return self


class ScheduleOut(BaseModel):
    timezone: str
    days: list[DaySchedule]
    exceptions: list[ExceptionOut] = Field(description="Только сегодняшние и будущие")
