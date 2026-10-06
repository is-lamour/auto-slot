"""admin magic-link login tokens

Revision ID: 0002
Revises: 0001
Create Date: 2026-10-06
"""
import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "admin_login_tokens",
        sa.Column("id", sa.Uuid(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_admin_login_tokens"),
        sa.ForeignKeyConstraint(
            ["organization_id"], ["organizations.id"],
            name="fk_admin_login_tokens_organization_id_organizations", ondelete="CASCADE",
        ),
        sa.UniqueConstraint("token_hash", name="uq_admin_login_tokens_token_hash"),
    )
    op.create_index("ix_admin_login_tokens_organization_id", "admin_login_tokens", ["organization_id"])


def downgrade() -> None:
    op.drop_table("admin_login_tokens")
