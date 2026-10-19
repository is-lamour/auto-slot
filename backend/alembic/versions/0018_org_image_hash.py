"""organizations: logo_hash / banner_hash — SHA-256 загруженных картинок для ссылок и ETag публичного API

Revision ID: 0018
Revises: 0017
Create Date: 2026-10-19
"""
import sqlalchemy as sa
from alembic import op

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("organizations", sa.Column("logo_hash", sa.String(64), nullable=True))
    op.add_column("organizations", sa.Column("banner_hash", sa.String(64), nullable=True))
    # Тот же хэш, что считает models.organization.image_hash: sha256 от UTF-8 строки data-URL.
    # Внешние https-ссылки остаются без хэша — публичный API отдаёт их как есть
    for column in ("logo", "banner"):
        op.execute(
            f"UPDATE organizations SET {column}_hash = encode(sha256(convert_to({column}_url, 'UTF8')), 'hex') "
            f"WHERE {column}_url LIKE 'data:%'"
        )


def downgrade() -> None:
    op.drop_column("organizations", "banner_hash")
    op.drop_column("organizations", "logo_hash")
