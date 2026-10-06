"""bookings.manage_token_hash: public ticket link for clients

Revision ID: 0004
Revises: 0003
Create Date: 2026-10-06
"""
import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("bookings", sa.Column("manage_token_hash", sa.String(64), nullable=True))
    op.create_unique_constraint("uq_bookings_manage_token_hash", "bookings", ["manage_token_hash"])
    # Поиск дублей по телефону клиента внутри СТО
    op.create_index("ix_bookings_org_phone", "bookings", ["organization_id", "client_phone"])


def downgrade() -> None:
    op.drop_index("ix_bookings_org_phone", table_name="bookings")
    op.drop_constraint("uq_bookings_manage_token_hash", "bookings", type_="unique")
    op.drop_column("bookings", "manage_token_hash")
