import datetime as dt
import re
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.phone import normalize_phone
from app.core.regions import Currency
from app.models import BookingSource, BookingStatus


class MagicLinkVerify(BaseModel):
    token: str = Field(min_length=10, max_length=200)


class AccessToken(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int = Field(description="Срок жизни, секунды")


class AdminOrganization(BaseModel):
    """Минимум, нужный фронтенду админки после входа."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    slug: str
    timezone: str
    currency: Currency


class _Ref(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str


class ServiceRef(_Ref):
    price: int
    duration_minutes: int


class BayRef(_Ref):
    pass


class AdminBooking(BaseModel):
    id: uuid.UUID
    status: BookingStatus
    source: BookingSource
    start_time: dt.datetime = Field(description="В часовом поясе СТО")
    end_time: dt.datetime
    service: ServiceRef = Field(description="Снимок услуги на момент записи")
    currency: Currency = Field(description="Валюта цены на момент записи")
    work_bay: BayRef
    client_name: str
    client_phone: str
    car_brand_model: str
    car_plate: str | None
    comment: str | None
    created_at: dt.datetime


class QuickBookingCreate(BaseModel):
    service_id: uuid.UUID
    date: dt.date = Field(description="Дата в часовом поясе СТО")
    time: dt.time = Field(description='Время старта "HH:MM" (часовой пояс СТО)')
    work_bay_id: uuid.UUID | None = Field(default=None, description="Не указан — первый свободный пост")
    client_name: str = Field(min_length=2, max_length=120)
    client_phone: str
    car_brand_model: str = Field(min_length=2, max_length=120)
    car_plate: str | None = Field(default=None, max_length=20)
    comment: str | None = Field(default=None, max_length=500)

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


class BookingStatusUpdate(BaseModel):
    status: BookingStatus
