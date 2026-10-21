import re
import uuid
import datetime as dt

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.phone import normalize_phone
from app.core.regions import Currency
from app.models import BookingStatus


class ServicePublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    description: str | None
    price: int
    duration_minutes: int


class ThemePublic(BaseModel):
    """Формат, который читает фронтенд (camelCase): см. frontend/src/types OrgTheme."""

    brand: str | None = None
    radius: str | None = None
    logoUrl: str | None = None
    bannerUrl: str | None = None


class OrganizationPublic(BaseModel):
    name: str
    slug: str
    phone: str
    address: str
    city: str
    timezone: str
    currency: Currency = "KZT"
    extra_phone: str | None = None
    whatsapp: str | None = None
    instagram: str | None = None
    website: str | None = None
    auto_confirm: bool
    online_booking: bool = Field(
        default=True, description="false — Telegram СТО не привязан: /book ответит 409 online_booking_unavailable"
    )
    services: list[ServicePublic]
    theme: ThemePublic = Field(default_factory=ThemePublic)


class SlotsResponse(BaseModel):
    date: dt.date
    service_id: uuid.UUID
    timezone: str
    slots: list[str] = Field(description='Времена старта в часовом поясе СТО, "HH:MM"')


class DaySlots(BaseModel):
    date: dt.date
    slots: list[str] = Field(description='Времена старта в часовом поясе СТО, "HH:MM"')


class SlotsRangeResponse(BaseModel):
    service_id: uuid.UUID
    timezone: str
    days: list[DaySlots] = Field(description="Дни подряд; прошедший день или день за горизонтом записи — пустой")


class BookingCreate(BaseModel):
    service_id: uuid.UUID
    date: dt.date
    time: dt.time = Field(description='Время старта из /slots, "HH:MM" (часовой пояс СТО)')
    client_name: str = Field(min_length=2, max_length=120)
    client_phone: str
    car_brand_model: str = Field(min_length=2, max_length=120)
    car_plate: str | None = Field(default=None, max_length=20)
    comment: str | None = Field(default=None, max_length=500)
    # Галочка «согласен на обработку персональных данных» (/consent). Без неё запись не принимается
    consent: bool = Field(default=False, description="Клиент отметил согласие на обработку персональных данных")
    # Поле-ловушка: в форме оно скрыто, человек его не заполняет. Непустое значение = бот (см. public.create_booking)
    user_note: str | None = Field(default=None, max_length=500)

    @field_validator("client_name", "car_brand_model", mode="before")
    @classmethod
    def _strip_required(cls, v: object) -> object:
        return re.sub(r"\s+", " ", v).strip() if isinstance(v, str) else v

    @field_validator("client_phone")
    @classmethod
    def _phone(cls, v: str) -> str:
        return normalize_phone(v)

    @field_validator("car_plate", "comment", mode="before")
    @classmethod
    def _strip_optional(cls, v: object) -> object:
        if isinstance(v, str):
            v = v.strip()
            return v or None
        return v

    @field_validator("car_plate")
    @classmethod
    def _plate_upper(cls, v: str | None) -> str | None:
        return v.upper().replace(" ", "") if v else v


class BookingPublic(BaseModel):
    id: uuid.UUID
    status: BookingStatus
    start_time: dt.datetime
    end_time: dt.datetime
    service_name: str
    service_price: int
    currency: Currency = Field(description="Валюта цены на момент записи")
    organization_name: str
    organization_address: str
    organization_phone: str
    car_brand_model: str
    car_plate: str | None = None


class BookingCreated(BookingPublic):
    """Ответ на создание: единственный момент, когда клиенту отдаётся секрет ссылки на талон."""

    manage_token: str


class BranchPublic(BaseModel):
    """Карточка филиала на витрине сети: только текст, без картинок (они весят сотни КБ)."""

    name: str
    slug: str
    address: str
    city: str
    phone: str
    online_booking: bool


class CompanyPublic(BaseModel):
    name: str
    slug: str
    branches: list[BranchPublic]
