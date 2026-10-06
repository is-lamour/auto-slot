"""organization theme fields; one-off working shifts in schedule_exceptions

Revision ID: 0003
Revises: 0002
Create Date: 2026-10-06
"""
import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("organizations", sa.Column("theme_brand", sa.String(7), nullable=True))
    op.add_column("organizations", sa.Column("theme_radius", sa.String(10), nullable=True))
    op.add_column("organizations", sa.Column("logo_url", sa.String(500), nullable=True))
    op.add_column("organizations", sa.Column("banner_url", sa.String(500), nullable=True))
    op.create_check_constraint(
        "ck_organizations_theme_radius_valid", "organizations", "theme_radius IN ('sharp', 'soft', 'round')"
    )

    # Существующие исключения — выходные: server_default=true сохраняет их смысл
    op.add_column(
        "schedule_exceptions",
        sa.Column("is_day_off", sa.Boolean(), server_default=sa.text("true"), nullable=False),
    )
    op.add_column("schedule_exceptions", sa.Column("start_time", sa.Time(), nullable=True))
    op.add_column("schedule_exceptions", sa.Column("end_time", sa.Time(), nullable=True))
    op.create_check_constraint(
        "ck_schedule_exceptions_window_valid",
        "schedule_exceptions",
        "is_day_off OR (start_time IS NOT NULL AND end_time IS NOT NULL AND end_time > start_time)",
    )


def downgrade() -> None:
    op.drop_constraint("ck_schedule_exceptions_window_valid", "schedule_exceptions", type_="check")
    op.drop_column("schedule_exceptions", "end_time")
    op.drop_column("schedule_exceptions", "start_time")
    op.drop_column("schedule_exceptions", "is_day_off")
    op.drop_constraint("ck_organizations_theme_radius_valid", "organizations", type_="check")
    op.drop_column("organizations", "banner_url")
    op.drop_column("organizations", "logo_url")
    op.drop_column("organizations", "theme_radius")
    op.drop_column("organizations", "theme_brand")
