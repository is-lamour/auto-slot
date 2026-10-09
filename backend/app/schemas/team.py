"""Схемы команды и приглашений: общие для кабинета владельца (/admin/team) и суперадминки."""

import re
import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.phone import normalize_phone
from app.models import UserRole


class UserOut(BaseModel):
    id: uuid.UUID
    full_name: str
    phone: str
    role: UserRole
    is_active: bool
    company_id: uuid.UUID | None
    organization_id: uuid.UUID | None
    organization_name: str | None = Field(description="null — владелец всей сети")
    created_at: datetime


class InviteOut(BaseModel):
    """Неиспользованное и непросроченное приглашение. Токен не возвращается: он виден один раз при создании."""

    id: uuid.UUID
    role: UserRole
    company_id: uuid.UUID | None
    organization_id: uuid.UUID | None
    organization_name: str | None
    phone: str | None
    full_name: str | None
    expires_at: datetime
    created_at: datetime


class InviteCreated(BaseModel):
    id: uuid.UUID
    invite_url: str = Field(description="<ADMIN_BASE_URL>/invite/accept?token=…  Показывается один раз")
    expires_at: datetime


class TeamOut(BaseModel):
    users: list[UserOut]
    invites: list[InviteOut]


class UserActiveUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    is_active: bool


def _squash(v: object) -> object:
    return (re.sub(r"\s+", " ", v).strip() or None) if isinstance(v, str) else v


def _phone_or_none(v: object) -> object:
    if isinstance(v, str):
        return normalize_phone(v) if v.strip() else None
    return v


class _InviteBase(BaseModel):
    model_config = ConfigDict(extra="forbid")

    phone: str | None = Field(default=None, description="Привязать приглашение к номеру")
    full_name: str | None = Field(default=None, max_length=120)

    _name = field_validator("full_name", mode="before")(_squash)
    _phone = field_validator("phone", mode="before")(_phone_or_none)


class TeamInviteCreate(_InviteBase):
    """Приглашение сотрудника владельцем: только менеджер или мастер, строго в один филиал."""

    role: UserRole
    organization_id: uuid.UUID

    @field_validator("role")
    @classmethod
    def _staff_only(cls, v: UserRole) -> UserRole:
        if v == UserRole.OWNER:
            raise ValueError("Владельцев приглашает только администратор платформы")
        return v


class OwnerInviteCreate(_InviteBase):
    """Приглашение владельца суперадмином: всей сети (только company_id) или одного СТО (organization_id)."""

    company_id: uuid.UUID | None = None
    organization_id: uuid.UUID | None = None
