import enum
import uuid
from datetime import datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ExcludeConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.organization import UUID_PK, Organization, Service, WorkBay


class BookingStatus(enum.StrEnum):
    PENDING = "pending"
    CONFIRMED = "confirmed"
    REJECTED = "rejected"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


class BookingSource(enum.StrEnum):
    CLIENT_WIDGET = "client_widget"
    MANUAL_ADMIN = "manual_admin"


# Статусы, которые занимают пост
ACTIVE_STATUSES = (BookingStatus.PENDING, BookingStatus.CONFIRMED)


def _enum(cls: type[enum.StrEnum], name: str) -> Enum:
    # Храним как VARCHAR + CHECK (не native ENUM) — проще миграции при добавлении статусов
    return Enum(
        cls,
        name=name,
        native_enum=False,
        length=20,
        create_constraint=True,
        values_callable=lambda e: [m.value for m in e],
    )


class Booking(Base):
    __tablename__ = "bookings"
    __table_args__ = (
        CheckConstraint("end_time > start_time", name="time_range_valid"),
        # Главная защита от двойной брони: на одном посту не могут пересекаться
        # интервалы активных (pending/confirmed) записей. Требует расширение btree_gist.
        ExcludeConstraint(
            ("work_bay_id", "="),
            (text("tstzrange(start_time, end_time)"), "&&"),
            using="gist",
            where=text("status IN ('pending', 'confirmed')"),
            name="ex_bookings_no_overlap",
        ),
        Index("ix_bookings_org_start", "organization_id", "start_time"),
        Index("ix_bookings_status_created", "status", "created_at"),
        Index("ix_bookings_org_phone", "organization_id", "client_phone"),
        Index("ix_bookings_org_created", "organization_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(**UUID_PK)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"))
    work_bay_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("work_bays.id"), index=True)
    service_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("services.id"), index=True)

    client_name: Mapped[str] = mapped_column(String(120))
    # Телефон (E.164: +7XXXXXXXXXX, +996…, +998…) и авто обязательны в виджете клиента;
    # NULL бывает только у записей мастера (Quick Booking): клиент «с улицы»
    client_phone: Mapped[str | None] = mapped_column(String(16))
    car_brand_model: Mapped[str | None] = mapped_column(String(120))
    car_plate: Mapped[str | None] = mapped_column(String(20))
    comment: Mapped[str | None] = mapped_column(Text)

    # Снимок услуги на момент записи (см. booking_service.service_snapshot): правка прайса или валюты СТО
    # не переписывает уже созданные записи. Талон, админка и бот читают эти поля, а не booking.service
    service_name: Mapped[str] = mapped_column(String(200))
    price: Mapped[int] = mapped_column(Integer)
    currency: Mapped[str] = mapped_column(String(3))
    duration_min: Mapped[int] = mapped_column(Integer)

    start_time: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    end_time: Mapped[datetime] = mapped_column(DateTime(timezone=True))

    status: Mapped[BookingStatus] = mapped_column(
        _enum(BookingStatus, "booking_status"), default=BookingStatus.PENDING
    )
    source: Mapped[BookingSource] = mapped_column(
        _enum(BookingSource, "booking_source"), default=BookingSource.CLIENT_WIDGET
    )
    # id сообщения с уведомлением в Telegram — чтобы обновлять его при смене статуса
    tg_message_id: Mapped[int | None] = mapped_column(BigInteger)
    # Когда уведомление о записи дошло до Telegram-чата СТО. NULL — ещё не доставлено:
    # фоновый воркер повторяет отправку, а таймер авто-истечения pending стартует с доставки
    notified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Кто из участников чата СТО нажал кнопку в Telegram (для подписи в карточке); NULL — смена не из бота
    status_actor: Mapped[str | None] = mapped_column(String(120))
    # SHA-256 секретного токена из ссылки на талон (/b/{slug}/t/{token}); сам токен не хранится.
    # NULL у записей, созданных мастером, и у старых записей
    manage_token_hash: Mapped[str | None] = mapped_column(String(64), unique=True)
    # Когда клиент отметил согласие на обработку персональных данных и какую редакцию текста (/consent)
    # он видел. NULL у записей мастера (согласие берёт сотрудник устно) и у записей до появления галочки
    consent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    consent_version: Mapped[str | None] = mapped_column(String(20))

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # FK не-null → INNER JOIN; благодаря этому работает SELECT ... FOR UPDATE OF bookings
    organization: Mapped[Organization] = relationship(lazy="joined", innerjoin=True)
    work_bay: Mapped[WorkBay] = relationship(lazy="joined", innerjoin=True)
    service: Mapped[Service] = relationship(lazy="joined", innerjoin=True)
