"""organizations.auto_confirm: new organizations confirm bookings manually by default

Revision ID: 0011
Revises: 0010
Create Date: 2026-10-08
"""
import sqlalchemy as sa
from alembic import op

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Только значение по умолчанию для НОВЫХ СТО: у существующих auto_confirm не меняется
    op.alter_column("organizations", "auto_confirm", server_default=sa.text("false"))


def downgrade() -> None:
    op.alter_column("organizations", "auto_confirm", server_default=sa.text("true"))
