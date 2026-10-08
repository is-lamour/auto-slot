"""organizations.currency (ISO 4217, default KZT)

Revision ID: 0009
Revises: 0008
Create Date: 2026-10-08
"""
import sqlalchemy as sa
from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None

_CURRENCIES = "'KZT','RUB','KGS','UZS','BYN','AZN','GEL','AMD','TJS','MDL','TMT','USD','EUR'"


def upgrade() -> None:
    op.add_column(
        "organizations",
        sa.Column("currency", sa.String(3), nullable=False, server_default=sa.text("'KZT'")),
    )
    op.create_check_constraint("ck_organizations_currency_valid", "organizations", f"currency IN ({_CURRENCIES})")


def downgrade() -> None:
    op.drop_constraint("ck_organizations_currency_valid", "organizations", type_="check")
    op.drop_column("organizations", "currency")
