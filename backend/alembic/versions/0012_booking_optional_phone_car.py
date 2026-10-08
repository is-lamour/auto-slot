"""bookings.client_phone / car_brand_model: nullable for quick bookings made by the master

Revision ID: 0012
Revises: 0011
Create Date: 2026-10-08
"""
import sqlalchemy as sa
from alembic import op

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Мастер записывает клиента «с улицы» без телефона и марки авто. Виджет клиента их по-прежнему требует
    op.alter_column("bookings", "client_phone", existing_type=sa.String(16), nullable=True)
    op.alter_column("bookings", "car_brand_model", existing_type=sa.String(120), nullable=True)


def downgrade() -> None:
    op.execute("UPDATE bookings SET client_phone = '' WHERE client_phone IS NULL")
    op.execute("UPDATE bookings SET car_brand_model = '' WHERE car_brand_model IS NULL")
    op.alter_column("bookings", "car_brand_model", existing_type=sa.String(120), nullable=False)
    op.alter_column("bookings", "client_phone", existing_type=sa.String(16), nullable=False)
