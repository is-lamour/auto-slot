"""granular permissions and titles for staff, telegram link, user-bound login tokens

Revision ID: 0015
Revises: 0014
Create Date: 2026-10-09
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None

# Бэкфилл: поведение уже существующих сотрудников не меняется (см. app/core/permissions.LEGACY_BY_ROLE).
# Значения продублированы здесь намеренно: миграция не должна зависеть от будущих правок приложения
MANAGER = ["bookings:read", "bookings:write", "bookings:cancel", "clients:view_phone",
           "services:manage", "bays:manage", "schedule:manage"]
MASTER = ["bookings:read", "bookings:write", "bookings:cancel", "clients:view_phone"]


def _array_literal(values: list[str]) -> str:
    return "ARRAY[" + ",".join(f"'{v}'" for v in values) + "]::varchar[]"


def upgrade() -> None:
    empty = sa.text("'{}'::varchar[]")
    for table in ("users", "invites"):
        op.add_column(table, sa.Column("title", sa.String(100), nullable=True))
        op.add_column(
            table,
            sa.Column("permissions", postgresql.ARRAY(sa.String(40)), nullable=False, server_default=empty),
        )
        op.execute(f"UPDATE {table} SET permissions = {_array_literal(MANAGER)} WHERE role = 'MANAGER'")
        op.execute(f"UPDATE {table} SET permissions = {_array_literal(MASTER)} WHERE role = 'MASTER'")

    op.add_column("users", sa.Column("telegram_user_id", sa.BigInteger(), nullable=True))
    op.create_unique_constraint("uq_users_telegram_user_id", "users", ["telegram_user_id"])

    op.add_column("invites", sa.Column("user_id", sa.Uuid(), nullable=True))
    op.create_foreign_key("fk_invites_user_id_users", "invites", "users", ["user_id"], ["id"])
    op.create_index("ix_invites_user_id", "invites", ["user_id"])

    op.alter_column("admin_login_tokens", "organization_id", existing_type=sa.Uuid(), nullable=True)
    op.add_column("admin_login_tokens", sa.Column("user_id", sa.Uuid(), nullable=True))
    op.add_column(
        "admin_login_tokens",
        sa.Column("purpose", sa.String(20), nullable=False, server_default=sa.text("'login'")),
    )
    op.create_foreign_key(
        "fk_admin_login_tokens_user_id_users", "admin_login_tokens", "users", ["user_id"], ["id"],
        ondelete="CASCADE",
    )
    op.create_index("ix_admin_login_tokens_user_id", "admin_login_tokens", ["user_id"])
    op.create_check_constraint(
        "ck_admin_login_tokens_target_present", "admin_login_tokens",
        "organization_id IS NOT NULL OR user_id IS NOT NULL",
    )


def downgrade() -> None:
    op.drop_constraint("ck_admin_login_tokens_target_present", "admin_login_tokens", type_="check")
    op.drop_index("ix_admin_login_tokens_user_id", table_name="admin_login_tokens")
    op.drop_constraint("fk_admin_login_tokens_user_id_users", "admin_login_tokens", type_="foreignkey")
    op.execute("DELETE FROM admin_login_tokens WHERE organization_id IS NULL")
    op.drop_column("admin_login_tokens", "purpose")
    op.drop_column("admin_login_tokens", "user_id")
    op.alter_column("admin_login_tokens", "organization_id", existing_type=sa.Uuid(), nullable=False)

    op.drop_index("ix_invites_user_id", table_name="invites")
    op.drop_constraint("fk_invites_user_id_users", "invites", type_="foreignkey")
    op.drop_column("invites", "user_id")

    op.drop_constraint("uq_users_telegram_user_id", "users", type_="unique")
    op.drop_column("users", "telegram_user_id")
    for table in ("invites", "users"):
        op.drop_column(table, "permissions")
        op.drop_column(table, "title")
