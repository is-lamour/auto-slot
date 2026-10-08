"""bookings: snapshot of the service at booking time (service_name, price, currency, duration_min)

Revision ID: 0010
Revises: 0009
Create Date: 2026-10-08
"""
import sqlalchemy as sa
from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None

_COLUMNS = ("service_name", "price", "currency", "duration_min")


def upgrade() -> None:
    op.add_column("bookings", sa.Column("service_name", sa.String(200), nullable=True))
    op.add_column("bookings", sa.Column("price", sa.Integer(), nullable=True))
    op.add_column("bookings", sa.Column("currency", sa.String(3), nullable=True))
    op.add_column("bookings", sa.Column("duration_min", sa.Integer(), nullable=True))
    # Существующие записи: название и цена — из услуги, валюта — из СТО (прежних значений взять неоткуда).
    # Длительность — фактическая (end - start): смена длительности услуги уже созданные записи не сдвигала
    op.execute(
        """
        UPDATE bookings AS b
        SET service_name = s.name,
            price = s.price,
            currency = o.currency,
            duration_min = (EXTRACT(EPOCH FROM (b.end_time - b.start_time)) / 60)::int
        FROM services AS s, organizations AS o
        WHERE s.id = b.service_id AND o.id = b.organization_id
        """
    )
    for column in _COLUMNS:
        op.alter_column("bookings", column, nullable=False)


def downgrade() -> None:
    for column in reversed(_COLUMNS):
        op.drop_column("bookings", column)
