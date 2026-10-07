"""organizations: contacts (extra_phone, whatsapp, instagram, website); Kazakhstan cities -> Asia/Almaty

Revision ID: 0006
Revises: 0005
Create Date: 2026-10-07
"""
import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None

# Весь Казахстан живёт по UTC+5 — отдельные города убраны из списка зон. Смещение у них совпадает с Almaty,
# а записи хранятся в UTC, поэтому визиты клиентов при переносе не сдвигаются.
_KZ_CITIES = ("Asia/Qyzylorda", "Asia/Aqtau", "Asia/Aqtobe", "Asia/Atyrau", "Asia/Oral")


def upgrade() -> None:
    op.add_column("organizations", sa.Column("extra_phone", sa.String(20), nullable=True))
    op.add_column("organizations", sa.Column("whatsapp", sa.String(20), nullable=True))
    op.add_column("organizations", sa.Column("instagram", sa.String(30), nullable=True))
    op.add_column("organizations", sa.Column("website", sa.String(300), nullable=True))
    op.execute(
        sa.text("UPDATE organizations SET timezone = 'Asia/Almaty' WHERE timezone IN :cities").bindparams(
            sa.bindparam("cities", expanding=True, value=list(_KZ_CITIES))
        )
    )


def downgrade() -> None:
    # Прежнее значение города не восстановить (оно не сохранялось); Almaty остаётся допустимым значением
    op.drop_column("organizations", "website")
    op.drop_column("organizations", "instagram")
    op.drop_column("organizations", "whatsapp")
    op.drop_column("organizations", "extra_phone")
