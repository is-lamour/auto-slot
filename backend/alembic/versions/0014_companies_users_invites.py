"""companies (station networks), users with password login, invites

Revision ID: 0014
Revises: 0013
Create Date: 2026-10-09
"""
import sqlalchemy as sa
from alembic import op

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None

ROLES = "'OWNER','MANAGER','MASTER'"
SCOPE_CHECK = "company_id IS NOT NULL OR organization_id IS NOT NULL"
STAFF_CHECK = "role = 'OWNER' OR organization_id IS NOT NULL"


def _scope_columns() -> list:
    return [
        sa.Column("company_id", sa.Uuid(), nullable=True),
        sa.Column("organization_id", sa.Uuid(), nullable=True),
        sa.Column("role", sa.String(20), nullable=False),
    ]


def _scope_constraints(table: str) -> list:
    return [
        sa.ForeignKeyConstraint(["company_id"], ["companies.id"], name=f"fk_{table}_company_id_companies"),
        sa.ForeignKeyConstraint(
            ["organization_id"], ["organizations.id"], name=f"fk_{table}_organization_id_organizations"
        ),
        sa.CheckConstraint(f"role IN ({ROLES})", name=f"ck_{table}_user_role"),
        sa.CheckConstraint(SCOPE_CHECK, name=f"ck_{table}_scope_present"),
        sa.CheckConstraint(STAFF_CHECK, name=f"ck_{table}_staff_has_organization"),
    ]


def upgrade() -> None:
    op.create_table(
        "companies",
        sa.Column("id", sa.Uuid(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("slug", sa.String(80), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_companies"),
        sa.UniqueConstraint("slug", name="uq_companies_slug"),
    )

    op.add_column("organizations", sa.Column("company_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_organizations_company_id_companies", "organizations", "companies", ["company_id"], ["id"],
        ondelete="SET NULL",
    )
    op.create_index("ix_organizations_company_id", "organizations", ["company_id"])

    op.create_table(
        "users",
        sa.Column("id", sa.Uuid(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("phone", sa.String(16), nullable=False),
        sa.Column("password_hash", sa.String(128), nullable=False),
        sa.Column("full_name", sa.String(120), nullable=False),
        *_scope_columns(),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_users"),
        sa.UniqueConstraint("phone", name="uq_users_phone"),
        *_scope_constraints("users"),
    )
    op.create_index("ix_users_company_id", "users", ["company_id"])
    op.create_index("ix_users_organization_id", "users", ["organization_id"])

    op.create_table(
        "invites",
        sa.Column("id", sa.Uuid(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False),
        *_scope_columns(),
        sa.Column("phone", sa.String(16), nullable=True),
        sa.Column("full_name", sa.String(120), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_invites"),
        sa.UniqueConstraint("token_hash", name="uq_invites_token_hash"),
        *_scope_constraints("invites"),
    )
    op.create_index("ix_invites_company_id", "invites", ["company_id"])
    op.create_index("ix_invites_organization_id", "invites", ["organization_id"])


def downgrade() -> None:
    op.drop_table("invites")
    op.drop_table("users")
    op.drop_index("ix_organizations_company_id", table_name="organizations")
    op.drop_constraint("fk_organizations_company_id_companies", "organizations", type_="foreignkey")
    op.drop_column("organizations", "company_id")
    op.drop_table("companies")
