"""organizations: logo/banner as Text (data-URL uploads); auto_confirm defaults to true for new orgs

Revision ID: 0005
Revises: 0004
Create Date: 2026-10-07
"""
import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("organizations", "logo_url", type_=sa.Text(), existing_type=sa.String(500), existing_nullable=True)
    op.alter_column("organizations", "banner_url", type_=sa.Text(), existing_type=sa.String(500), existing_nullable=True)
    # Только значение по умолчанию для НОВЫХ СТО: у существующих auto_confirm не меняется
    op.alter_column("organizations", "auto_confirm", server_default=sa.text("true"))


def downgrade() -> None:
    op.alter_column("organizations", "auto_confirm", server_default=sa.text("false"))
    # Загруженные картинки не влезут в 500 символов — при откате сбрасываем их
    op.execute("UPDATE organizations SET logo_url = NULL WHERE length(logo_url) > 500")
    op.execute("UPDATE organizations SET banner_url = NULL WHERE length(banner_url) > 500")
    op.alter_column("organizations", "banner_url", type_=sa.String(500), existing_type=sa.Text(), existing_nullable=True)
    op.alter_column("organizations", "logo_url", type_=sa.String(500), existing_type=sa.Text(), existing_nullable=True)
