import hashlib
import secrets
import uuid
from datetime import date, datetime, time

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    Time,
    UniqueConstraint,
    event,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.core.regions import CURRENCIES

UUID_PK = dict(primary_key=True, default=uuid.uuid4, server_default=text("gen_random_uuid()"))


def new_bind_token() -> str:
    return secrets.token_urlsafe(16)


def hash_bind_token(token: str) -> str:
    """SHA-256 токена привязки: в БД открытый токен не хранится. Токен случайный (128 бит), соль не нужна."""
    return hashlib.sha256(token.encode()).hexdigest()


class Organization(Base):
    """СТО / автосервис."""

    __tablename__ = "organizations"
    __table_args__ = (
        CheckConstraint("slot_step_minutes > 0", name="slot_step_positive"),
        CheckConstraint("min_lead_minutes >= 0", name="min_lead_non_negative"),
        CheckConstraint("pending_timeout_minutes > 0", name="pending_timeout_positive"),
        CheckConstraint(
            "pending_timeout_action IN ('confirm', 'reject')", name="pending_timeout_action_valid"
        ),
        CheckConstraint("theme_radius IN ('sharp', 'soft', 'round')", name="theme_radius_valid"),
        CheckConstraint(
            "currency IN (" + ",".join(f"'{c}'" for c in CURRENCIES) + ")", name="currency_valid"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(**UUID_PK)
    name: Mapped[str] = mapped_column(String(200))
    slug: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    phone: Mapped[str] = mapped_column(String(20))
    address: Mapped[str] = mapped_column(String(300))
    city: Mapped[str] = mapped_column(String(80))
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Almaty", server_default="Asia/Almaty")
    # Валюта цен услуг (ISO 4217). Только подпись: суммы не пересчитываются при смене
    currency: Mapped[str] = mapped_column(String(3), default="KZT", server_default="KZT")

    # --- контакты (необязательные; нормализуются в schemas.admin_config) ---
    extra_phone: Mapped[str | None] = mapped_column(String(20))
    whatsapp: Mapped[str | None] = mapped_column(String(20))  # только цифры, для https://wa.me/<цифры>
    instagram: Mapped[str | None] = mapped_column(String(30))  # username без @
    website: Mapped[str | None] = mapped_column(String(300))  # http(s)-ссылка

    telegram_chat_id: Mapped[int | None] = mapped_column(BigInteger, unique=True)
    # Владелец, привязавший ГРУППОВОЙ чат: его личный чат с ботом даёт право на /login
    # (id личного чата = id пользователя). Для привязки в личке не заполняется
    owner_telegram_id: Mapped[int | None] = mapped_column(BigInteger, unique=True, index=True)
    # Одноразовый токен привязки чата (t.me/<bot>?start=<token>): храним только SHA-256 и срок жизни.
    # Открытый токен виден один раз, при выпуске (organization_service.issue_bind_token). NULL — активной ссылки нет.
    telegram_bind_token_hash: Mapped[str | None] = mapped_column(String(64), unique=True)
    telegram_bind_token_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    # --- настройки записи ---
    # Новые СТО подтверждают записи вручную (защита от фальшивых заявок); автоподтверждение — тумблер в настройках
    auto_confirm: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    slot_step_minutes: Mapped[int] = mapped_column(Integer, default=30, server_default=text("30"))
    min_lead_minutes: Mapped[int] = mapped_column(Integer, default=30, server_default=text("30"))
    pending_timeout_minutes: Mapped[int] = mapped_column(Integer, default=30, server_default=text("30"))
    # Что делать с pending, на которую владелец не ответил: 'confirm' | 'reject'
    pending_timeout_action: Mapped[str] = mapped_column(
        String(10), default="reject", server_default=text("'reject'")
    )

    # --- оформление страницы записи (всё необязательно: без темы виджет нейтральный) ---
    theme_brand: Mapped[str | None] = mapped_column(String(7))  # "#RRGGBB"
    theme_radius: Mapped[str | None] = mapped_column(String(10))  # sharp | soft | round
    # https-ссылка (старые данные) или data-URL загруженного файла (см. schemas.admin_config._image)
    # deferred: до ~0,5 МБ каждая — не тянем их в каждый SELECT (Booking.organization грузится JOIN'ом).
    # Где нужны — догружаются явно: organization_service.load_images
    logo_url: Mapped[str | None] = mapped_column(Text, deferred=True)
    banner_url: Mapped[str | None] = mapped_column(Text, deferred=True)
    # SHA-256 data-URL картинки (NULL — картинки нет или это внешняя https-ссылка). Ставится само при записи
    # logo_url/banner_url (см. _sync_image_hash): по нему публичный API строит ссылку ?v= и ETag, не читая base64
    logo_hash: Mapped[str | None] = mapped_column(String(64))
    banner_hash: Mapped[str | None] = mapped_column(String(64))

    # Отключает СТО целиком: виджет и публичное API дают 404, вход в админку закрыт. Данные не удаляются
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))

    # Сеть, к которой относится филиал. NULL — одиночное СТО (прежнее поведение)
    company_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("companies.id", ondelete="SET NULL"), index=True
    )

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


def image_hash(value: str | None) -> str | None:
    """Хэш загруженной картинки (data-URL); у внешней https-ссылки и пустого поля хэша нет."""
    if value is None or not value.startswith("data:"):
        return None
    return hashlib.sha256(value.encode()).hexdigest()


@event.listens_for(Organization.logo_url, "set")
def _sync_logo_hash(target: Organization, value: str | None, _old: object, _initiator: object) -> None:
    target.logo_hash = image_hash(value)


@event.listens_for(Organization.banner_url, "set")
def _sync_banner_hash(target: Organization, value: str | None, _old: object, _initiator: object) -> None:
    target.banner_hash = image_hash(value)


class WorkBay(Base):
    """Рабочий пост / подъемник / яма."""

    __tablename__ = "work_bays"

    id: Mapped[uuid.UUID] = mapped_column(**UUID_PK)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(100))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    # Порядок автоподбора поста: меньше — раньше
    sort_order: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))


class Service(Base):
    __tablename__ = "services"
    __table_args__ = (CheckConstraint("duration_minutes > 0", name="duration_positive"),)

    id: Mapped[uuid.UUID] = mapped_column(**UUID_PK)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    price: Mapped[int] = mapped_column(Integer)  # в валюте СТО (organizations.currency)
    duration_minutes: Mapped[int] = mapped_column(Integer)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))


class ScheduleRule(Base):
    """Рабочее окно на день недели (0=Пн … 6=Вс).

    На один день может быть несколько окон — так делается обеденный перерыв.
    Если у дня есть строка с is_day_off=true или нет ни одной строки — день выходной.
    """

    __tablename__ = "schedule_rules"
    __table_args__ = (
        CheckConstraint("day_of_week BETWEEN 0 AND 6", name="day_of_week_range"),
        CheckConstraint("is_day_off OR end_time > start_time", name="window_valid"),
    )

    id: Mapped[uuid.UUID] = mapped_column(**UUID_PK)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), index=True
    )
    day_of_week: Mapped[int] = mapped_column(Integer)
    start_time: Mapped[time] = mapped_column(Time)
    end_time: Mapped[time] = mapped_column(Time)
    is_day_off: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))


class ScheduleException(Base):
    """Исключение из недельного графика на конкретную дату.

    is_day_off=true — выходной (праздник, санитарный день);
    is_day_off=false — разовая рабочая смена start_time–end_time: заменяет правила этого дня недели
    целиком (например, работаем в обычно выходное воскресенье).
    """

    __tablename__ = "schedule_exceptions"
    __table_args__ = (
        UniqueConstraint("organization_id", "date"),
        CheckConstraint(
            "is_day_off OR (start_time IS NOT NULL AND end_time IS NOT NULL AND end_time > start_time)",
            name="window_valid",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(**UUID_PK)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), index=True
    )
    date: Mapped[date] = mapped_column(Date)
    reason: Mapped[str | None] = mapped_column(String(200))
    is_day_off: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    start_time: Mapped[time | None] = mapped_column(Time)
    end_time: Mapped[time | None] = mapped_column(Time)
