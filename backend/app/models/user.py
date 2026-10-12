import enum
import uuid
from datetime import datetime

from sqlalchemy import (
    ARRAY,
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Enum,
    ForeignKey,
    Integer,
    String,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.organization import UUID_PK


class UserRole(enum.StrEnum):
    OWNER = "OWNER"
    MANAGER = "MANAGER"
    MASTER = "MASTER"


def _role_enum() -> Enum:
    # VARCHAR + CHECK, как у статусов записи (см. models.booking._enum)
    return Enum(
        UserRole,
        name="user_role",
        native_enum=False,
        length=20,
        create_constraint=True,
        values_callable=lambda e: [m.value for m in e],
    )


# Общие правила для users и invites: у записи есть сеть или СТО, а MANAGER/MASTER привязаны к конкретному СТО
_SCOPE_CHECK = "company_id IS NOT NULL OR organization_id IS NOT NULL"
_STAFF_CHECK = "role = 'OWNER' OR organization_id IS NOT NULL"


class User(Base):
    """Сотрудник или владелец: вход по телефону и паролю.

    OWNER с organization_id = NULL видит все филиалы своей сети (company_id);
    во всех остальных случаях доступ строго к одному СТО (organization_id).
    """

    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint(_SCOPE_CHECK, name="scope_present"),
        CheckConstraint(_STAFF_CHECK, name="staff_has_organization"),
    )

    id: Mapped[uuid.UUID] = mapped_column(**UUID_PK)
    phone: Mapped[str] = mapped_column(String(16), unique=True)
    password_hash: Mapped[str] = mapped_column(String(128))
    full_name: Mapped[str] = mapped_column(String(120))
    company_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("companies.id"), index=True)
    organization_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("organizations.id"), index=True)
    role: Mapped[UserRole] = mapped_column(_role_enum())
    # Должность для интерфейса («Администратор», «Диагност») и права; у OWNER права не хранятся — ему доступно всё
    title: Mapped[str | None] = mapped_column(String(100))
    permissions: Mapped[list[str]] = mapped_column(
        ARRAY(String(40)), default=list, server_default=text("'{}'::varchar[]")
    )
    # Telegram-аккаунт сотрудника: привязывается явно из кабинета, по нему бот выдаёт ссылку входа /login
    telegram_user_id: Mapped[int | None] = mapped_column(BigInteger, unique=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    # Версия сессий: попадает в JWT (tv) и сверяется на каждом запросе. Рост версии (сброс пароля, увольнение,
    # «разлогинить») делает недействительными все выданные раньше JWT этого сотрудника
    token_version: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Invite(Base):
    """Одноразовая ссылка-приглашение на регистрацию. В БД только SHA-256 токена."""

    __tablename__ = "invites"
    __table_args__ = (
        CheckConstraint(_SCOPE_CHECK, name="scope_present"),
        CheckConstraint(_STAFF_CHECK, name="staff_has_organization"),
    )

    id: Mapped[uuid.UUID] = mapped_column(**UUID_PK)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    company_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("companies.id"), index=True)
    organization_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("organizations.id"), index=True)
    role: Mapped[UserRole] = mapped_column(_role_enum())
    # Если задан — зарегистрироваться можно только с этим номером; имя — подсказка для формы
    phone: Mapped[str | None] = mapped_column(String(16))
    full_name: Mapped[str | None] = mapped_column(String(120))
    title: Mapped[str | None] = mapped_column(String(100))
    permissions: Mapped[list[str]] = mapped_column(
        ARRAY(String(40)), default=list, server_default=text("'{}'::varchar[]")
    )
    # Задан — это приглашение «вернуть доступ» существующему сотруднику: принятие задаёт ему новый пароль
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
