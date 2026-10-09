import uuid
from datetime import datetime

from sqlalchemy import DateTime, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.organization import UUID_PK


class Company(Base):
    """Сеть СТО (бренд). СТО без company_id — одиночное, его поведение не менялось."""

    __tablename__ = "companies"

    id: Mapped[uuid.UUID] = mapped_column(**UUID_PK)
    name: Mapped[str] = mapped_column(String(200))
    # Адрес витрины сети /b/<slug>. NULL — витрины нет, у филиалов только прямые ссылки.
    # Пространство имён общее с organizations.slug (проверяется в organization_service.ensure_slug_free)
    slug: Mapped[str | None] = mapped_column(String(80), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
