"""organizations.is_active: superadmin can switch a station off without deleting its data

Revision ID: 0013
Revises: 0012
Create Date: 2026-10-08
"""
import sqlalchemy as sa
from alembic import op

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "organizations", sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true"))
    )


def downgrade() -> None:
    op.drop_column("organizations", "is_active")
