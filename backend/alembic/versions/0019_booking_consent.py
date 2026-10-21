"""bookings: consent_at / consent_version — согласие клиента на обработку персональных данных

Revision ID: 0019
Revises: 0018
Create Date: 2026-10-21
"""
import sqlalchemy as sa
from alembic import op

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Обе колонки nullable: старые записи и записи мастера остаются без отметки, таблица не переписывается
    op.add_column("bookings", sa.Column("consent_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("bookings", sa.Column("consent_version", sa.String(20), nullable=True))


def downgrade() -> None:
    op.drop_column("bookings", "consent_version")
    op.drop_column("bookings", "consent_at")
