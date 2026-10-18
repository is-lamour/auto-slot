"""organizations: telegram_bind_token -> SHA-256 хэш + срок жизни 7 дней

Revision ID: 0017
Revises: 0016
Create Date: 2026-10-18
"""
import sqlalchemy as sa
from alembic import op

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("organizations", sa.Column("telegram_bind_token_hash", sa.String(64), nullable=True))
    op.add_column(
        "organizations", sa.Column("telegram_bind_token_expires_at", sa.DateTime(timezone=True), nullable=True)
    )
    # Уже выданные ссылки продолжают работать, но теперь неделю: хэшируем открытые токены и ставим срок от момента деплоя
    op.execute(
        "UPDATE organizations SET "
        "telegram_bind_token_hash = encode(sha256(convert_to(telegram_bind_token, 'UTF8')), 'hex'), "
        "telegram_bind_token_expires_at = now() + interval '7 days'"
    )
    op.create_unique_constraint(
        "uq_organizations_telegram_bind_token_hash", "organizations", ["telegram_bind_token_hash"]
    )
    op.drop_column("organizations", "telegram_bind_token")  # вместе с uq_organizations_telegram_bind_token


def downgrade() -> None:
    # Открытые токены из хэшей не восстановить: выдаём новые случайные, ссылки нужно выпустить заново
    op.add_column("organizations", sa.Column("telegram_bind_token", sa.String(64), nullable=True))
    op.execute("UPDATE organizations SET telegram_bind_token = replace(gen_random_uuid()::text, '-', '')")
    op.alter_column("organizations", "telegram_bind_token", nullable=False)
    op.create_unique_constraint("uq_organizations_telegram_bind_token", "organizations", ["telegram_bind_token"])
    op.drop_constraint("uq_organizations_telegram_bind_token_hash", "organizations", type_="unique")
    op.drop_column("organizations", "telegram_bind_token_expires_at")
    op.drop_column("organizations", "telegram_bind_token_hash")
