import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, String, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.organization import UUID_PK


class AdminLoginToken(Base):
    """Одноразовая magic-ссылка входа в админку, выданная ботом по /login.

    В БД хранится только SHA-256 токена: утечка дампа не даёт войти в админку.
    """

    __tablename__ = "admin_login_tokens"
    __table_args__ = (CheckConstraint("organization_id IS NOT NULL OR user_id IS NOT NULL", name="target_present"),)

    id: Mapped[uuid.UUID] = mapped_column(**UUID_PK)
    # Токен входа в СТО (Telegram /login, поддержка) либо сотрудника (бот владельца сети, вход как владелец)
    organization_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    # login — обычный вход; impersonate — вход суперадмина (вкладочная сессия); telegram_link — привязка Telegram
    purpose: Mapped[str] = mapped_column(String(20), default="login", server_default=text("'login'"))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
