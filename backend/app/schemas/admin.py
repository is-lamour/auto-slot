import datetime as dt
from typing import Literal
import re
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.phone import normalize_phone
from app.core.regions import Currency
from app.core.security import PASSWORD_MAX_BYTES, PASSWORD_MIN
from app.models import BookingSource, BookingStatus, UserRole


class MagicLinkVerify(BaseModel):
    token: str = Field(min_length=10, max_length=200)


class AccessToken(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int = Field(description="Срок жизни, секунды")
    session: Literal["persistent", "tab"] = Field(
        default="persistent",
        description="tab — вход суперадмина: токен хранится только во вкладке и не затирает обычный вход браузера",
    )
    impersonated: bool = Field(default=False, description="Сессия поддержки (вход суперадмина)")


class MagicLinkPreview(BaseModel):
    """Кого впустит ссылка входа (токен не расходуется): страница предупреждает о замене текущей сессии."""

    kind: Literal["organization", "user"]
    name: str = Field(description="Название СТО или имя сотрудника")
    detail: str | None = Field(description="Сеть и роль сотрудника; для СТО null")
    session: Literal["persistent", "tab"]
    impersonated: bool


class AdminOrganization(BaseModel):
    """Минимум, нужный фронтенду админки после входа."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    slug: str
    timezone: str
    currency: Currency


class BranchRef(BaseModel):
    id: uuid.UUID
    name: str
    slug: str


class AdminUserRef(BaseModel):
    id: uuid.UUID
    full_name: str
    phone: str
    role: UserRole
    title: str | None = None


class CompanyRef(BaseModel):
    id: uuid.UUID
    name: str


class AdminMe(AdminOrganization):
    """GET /admin/auth/me: активный филиал + кто вошёл и какие филиалы ему доступны."""

    role: UserRole
    permissions: list[str] = Field(description="Что разрешено; у владельца и Telegram-сессии — все права")
    telegram_linked: bool = Field(default=False, description="Telegram-аккаунт сотрудника привязан (вход через бота)")
    impersonated: bool = Field(default=False, description="Сессия поддержки (вход суперадмина)")
    demo: bool = Field(default=False, description="Публичная демо-сессия с лендинга: настройки менять нельзя")
    user: AdminUserRef | None = Field(description="null — вход по ссылке из Telegram (без сотрудника в БД)")
    company: CompanyRef | None
    branches: list[BranchRef] = Field(description="Филиалы, между которыми можно переключаться")


def validate_password(value: str) -> str:
    if len(value) < PASSWORD_MIN:
        raise ValueError(f"Пароль не короче {PASSWORD_MIN} символов")
    if len(value.encode()) > PASSWORD_MAX_BYTES:
        raise ValueError(f"Пароль слишком длинный (не более {PASSWORD_MAX_BYTES} байт)")
    return value


class TelegramLink(BaseModel):
    url: str = Field(description="t.me/<бот>?start=ulink_<токен>: откройте в Telegram и нажмите «Запустить»")
    expires_in_minutes: int


class LoginRequest(BaseModel):
    phone: str = Field(min_length=1, max_length=40)
    password: str = Field(min_length=1, max_length=200)


class PasswordResetToken(BaseModel):
    token: str = Field(min_length=10, max_length=200)


class PasswordResetPreview(BaseModel):
    """Что видит сотрудник на странице сброса пароля (токен не расходуется)."""

    full_name: str


class PasswordResetConfirm(PasswordResetToken):
    password: str

    _password = field_validator("password")(validate_password)


class ForgotPasswordRequest(BaseModel):
    phone: str = Field(min_length=1, max_length=40)


class ForgotPasswordResponse(BaseModel):
    message: str = Field(description="Один и тот же текст для любого номера: наличие аккаунта не раскрывается")


class InviteToken(BaseModel):
    token: str = Field(min_length=10, max_length=200)


class InvitePreview(BaseModel):
    """Что видит человек на странице приглашения до регистрации."""

    company_name: str | None
    organization_name: str | None
    role: UserRole
    phone: str | None = Field(description="Задан — зарегистрироваться можно только с этим номером")
    full_name: str | None
    title: str | None = None
    reset: bool = Field(default=False, description="Приглашение «вернуть доступ»: задаётся новый пароль")


class InviteAccept(InviteToken):
    full_name: str | None = Field(default=None, max_length=120)
    phone: str | None = Field(default=None, max_length=40)
    password: str

    @field_validator("full_name", mode="before")
    @classmethod
    def _name(cls, v: object) -> object:
        return (re.sub(r"\s+", " ", v).strip() or None) if isinstance(v, str) else v

    @field_validator("phone", mode="before")
    @classmethod
    def _phone(cls, v: object) -> object:
        if isinstance(v, str):
            return normalize_phone(v) if v.strip() else None
        return v

    _password = field_validator("password")(validate_password)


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
    client_phone: str | None = Field(description="NULL — запись мастера без телефона клиента; при client_phone_hidden — маска")
    client_phone_hidden: bool = Field(default=False, description="У сотрудника нет права clients:view_phone")
    car_brand_model: str | None
    car_plate: str | None
    comment: str | None
    created_at: dt.datetime


# Имя в записи мастера, если он его не указал
WALK_IN_NAME = "Клиент с улицы"


class QuickBookingCreate(BaseModel):
    """Обязательны только услуга, дата и время: мастер записывает клиента на ходу."""

    service_id: uuid.UUID
    date: dt.date = Field(description="Дата в часовом поясе СТО")
    time: dt.time = Field(description='Время старта "HH:MM" (часовой пояс СТО)')
    work_bay_id: uuid.UUID | None = Field(default=None, description="Не указан — первый свободный пост")
    client_name: str = Field(default=WALK_IN_NAME, min_length=2, max_length=120)
    client_phone: str | None = None
    car_brand_model: str | None = Field(default=None, min_length=2, max_length=120)
    car_plate: str | None = Field(default=None, max_length=20)
    comment: str | None = Field(default=None, max_length=500)

    @field_validator("client_name", mode="before")
    @classmethod
    def _name_or_walk_in(cls, v: object) -> object:
        if v is None:
            return WALK_IN_NAME
        return (re.sub(r"\s+", " ", v).strip() or WALK_IN_NAME) if isinstance(v, str) else v

    @field_validator("car_brand_model", mode="before")
    @classmethod
    def _car(cls, v: object) -> object:
        return (re.sub(r"\s+", " ", v).strip() or None) if isinstance(v, str) else v

    @field_validator("client_phone", mode="before")
    @classmethod
    def _phone(cls, v: object) -> object:
        # Пусто — телефона нет; указан — проверяется так же строго, как в виджете
        if isinstance(v, str):
            return normalize_phone(v) if v.strip() else None
        return v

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
