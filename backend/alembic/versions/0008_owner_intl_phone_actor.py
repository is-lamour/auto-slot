"""organizations.owner_telegram_id (login of the owner when the chat is a group), bookings.client_phone up to E.164, bookings.status_actor

Revision ID: 0008
Revises: 0007
Create Date: 2026-10-07
"""
import sqlalchemy as sa
from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("organizations", sa.Column("owner_telegram_id", sa.BigInteger(), nullable=True))
    op.create_index("ix_organizations_owner_telegram_id", "organizations", ["owner_telegram_id"], unique=True)
    # E.164: «+» и до 15 цифр
    op.alter_column("bookings", "client_phone", existing_type=sa.String(12), type_=sa.String(16))
    op.add_column("bookings", sa.Column("status_actor", sa.String(120), nullable=True))


def downgrade() -> None:
    op.drop_column("bookings", "status_actor")
    # Откат упадёт, если в БД уже есть международные номера длиннее 12 символов (данные не теряем молча)
    op.alter_column("bookings", "client_phone", existing_type=sa.String(16), type_=sa.String(12))
    op.drop_index("ix_organizations_owner_telegram_id", table_name="organizations")
    op.drop_column("organizations", "owner_telegram_id")
