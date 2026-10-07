"""bookings: notified_at (delivery of the Telegram notification) + index for the per-organization daily limit

Revision ID: 0007
Revises: 0006
Create Date: 2026-10-07
"""
import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("bookings", sa.Column("notified_at", sa.DateTime(timezone=True), nullable=True))
    # Существующие записи считаем доставленными: иначе воркер повторов разослал бы по ним уведомления заново
    op.execute("UPDATE bookings SET notified_at = created_at")
    op.create_index("ix_bookings_org_created", "bookings", ["organization_id", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_bookings_org_created", table_name="bookings")
    op.drop_column("bookings", "notified_at")
