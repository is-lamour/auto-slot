"""users.token_version: revoke issued JWT sessions on password reset, dismissal and forced logout

Revision ID: 0016
Revises: 0015
Create Date: 2026-10-12
"""
import sqlalchemy as sa
from alembic import op

revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 0 у всех: уже выданные JWT без поля tv считаются версией 0 и продолжают работать после деплоя
    op.add_column("users", sa.Column("token_version", sa.Integer(), nullable=False, server_default=sa.text("0")))


def downgrade() -> None:
    # Токены сброса пароля живут в admin_login_tokens: прежний код принял бы их за ссылку входа
    op.execute("DELETE FROM admin_login_tokens WHERE purpose = 'password_reset'")
    op.drop_column("users", "token_version")
