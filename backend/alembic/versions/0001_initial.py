"""initial schema

Revision ID: 0001
Revises:
Create Date: 2026-10-05
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None

UUID_DEFAULT = sa.text("gen_random_uuid()")


def upgrade() -> None:
    # Нужен для EXCLUDE-констрейнта с равенством по uuid
    op.execute("CREATE EXTENSION IF NOT EXISTS btree_gist")

    op.create_table(
        "organizations",
        sa.Column("id", sa.Uuid(), server_default=UUID_DEFAULT, nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("slug", sa.String(80), nullable=False),
        sa.Column("phone", sa.String(20), nullable=False),
        sa.Column("address", sa.String(300), nullable=False),
        sa.Column("city", sa.String(80), nullable=False),
        sa.Column("timezone", sa.String(64), server_default="Asia/Almaty", nullable=False),
        sa.Column("telegram_chat_id", sa.BigInteger(), nullable=True),
        sa.Column("telegram_bind_token", sa.String(64), nullable=False),
        sa.Column("auto_confirm", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("slot_step_minutes", sa.Integer(), server_default=sa.text("30"), nullable=False),
        sa.Column("min_lead_minutes", sa.Integer(), server_default=sa.text("30"), nullable=False),
        sa.Column("pending_timeout_minutes", sa.Integer(), server_default=sa.text("30"), nullable=False),
        sa.Column("pending_timeout_action", sa.String(10), server_default=sa.text("'reject'"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_organizations"),
        sa.UniqueConstraint("telegram_chat_id", name="uq_organizations_telegram_chat_id"),
        sa.UniqueConstraint("telegram_bind_token", name="uq_organizations_telegram_bind_token"),
        sa.CheckConstraint("slot_step_minutes > 0", name="ck_organizations_slot_step_positive"),
        sa.CheckConstraint("min_lead_minutes >= 0", name="ck_organizations_min_lead_non_negative"),
        sa.CheckConstraint("pending_timeout_minutes > 0", name="ck_organizations_pending_timeout_positive"),
        sa.CheckConstraint(
            "pending_timeout_action IN ('confirm', 'reject')",
            name="ck_organizations_pending_timeout_action_valid",
        ),
    )
    op.create_index("ix_organizations_slug", "organizations", ["slug"], unique=True)

    op.create_table(
        "work_bays",
        sa.Column("id", sa.Uuid(), server_default=UUID_DEFAULT, nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("sort_order", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_work_bays"),
        sa.ForeignKeyConstraint(
            ["organization_id"], ["organizations.id"], name="fk_work_bays_organization_id_organizations",
            ondelete="CASCADE",
        ),
    )
    op.create_index("ix_work_bays_organization_id", "work_bays", ["organization_id"])

    op.create_table(
        "services",
        sa.Column("id", sa.Uuid(), server_default=UUID_DEFAULT, nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("price", sa.Integer(), nullable=False),
        sa.Column("duration_minutes", sa.Integer(), nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_services"),
        sa.ForeignKeyConstraint(
            ["organization_id"], ["organizations.id"], name="fk_services_organization_id_organizations",
            ondelete="CASCADE",
        ),
        sa.CheckConstraint("duration_minutes > 0", name="ck_services_duration_positive"),
    )
    op.create_index("ix_services_organization_id", "services", ["organization_id"])

    op.create_table(
        "schedule_rules",
        sa.Column("id", sa.Uuid(), server_default=UUID_DEFAULT, nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("day_of_week", sa.Integer(), nullable=False),
        sa.Column("start_time", sa.Time(), nullable=False),
        sa.Column("end_time", sa.Time(), nullable=False),
        sa.Column("is_day_off", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_schedule_rules"),
        sa.ForeignKeyConstraint(
            ["organization_id"], ["organizations.id"],
            name="fk_schedule_rules_organization_id_organizations", ondelete="CASCADE",
        ),
        sa.CheckConstraint("day_of_week BETWEEN 0 AND 6", name="ck_schedule_rules_day_of_week_range"),
        sa.CheckConstraint("is_day_off OR end_time > start_time", name="ck_schedule_rules_window_valid"),
    )
    op.create_index("ix_schedule_rules_organization_id", "schedule_rules", ["organization_id"])

    op.create_table(
        "schedule_exceptions",
        sa.Column("id", sa.Uuid(), server_default=UUID_DEFAULT, nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("reason", sa.String(200), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_schedule_exceptions"),
        sa.ForeignKeyConstraint(
            ["organization_id"], ["organizations.id"],
            name="fk_schedule_exceptions_organization_id_organizations", ondelete="CASCADE",
        ),
        sa.UniqueConstraint("organization_id", "date", name="uq_schedule_exceptions_organization_id"),
    )
    op.create_index("ix_schedule_exceptions_organization_id", "schedule_exceptions", ["organization_id"])

    op.create_table(
        "bookings",
        sa.Column("id", sa.Uuid(), server_default=UUID_DEFAULT, nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("work_bay_id", sa.Uuid(), nullable=False),
        sa.Column("service_id", sa.Uuid(), nullable=False),
        sa.Column("client_name", sa.String(120), nullable=False),
        sa.Column("client_phone", sa.String(12), nullable=False),
        sa.Column("car_brand_model", sa.String(120), nullable=False),
        sa.Column("car_plate", sa.String(20), nullable=True),
        sa.Column("comment", sa.Text(), nullable=True),
        sa.Column("start_time", sa.DateTime(timezone=True), nullable=False),
        sa.Column("end_time", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "status",
            sa.Enum(
                "pending", "confirmed", "rejected", "completed", "cancelled",
                name="booking_status", native_enum=False, length=20, create_constraint=True,
            ),
            nullable=False,
        ),
        sa.Column(
            "source",
            sa.Enum(
                "client_widget", "manual_admin",
                name="booking_source", native_enum=False, length=20, create_constraint=True,
            ),
            nullable=False,
        ),
        sa.Column("tg_message_id", sa.BigInteger(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_bookings"),
        sa.ForeignKeyConstraint(
            ["organization_id"], ["organizations.id"],
            name="fk_bookings_organization_id_organizations", ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["work_bay_id"], ["work_bays.id"], name="fk_bookings_work_bay_id_work_bays"),
        sa.ForeignKeyConstraint(["service_id"], ["services.id"], name="fk_bookings_service_id_services"),
        sa.CheckConstraint("end_time > start_time", name="ck_bookings_time_range_valid"),
    )
    op.create_index("ix_bookings_work_bay_id", "bookings", ["work_bay_id"])
    op.create_index("ix_bookings_service_id", "bookings", ["service_id"])
    op.create_index("ix_bookings_org_start", "bookings", ["organization_id", "start_time"])
    op.create_index("ix_bookings_status_created", "bookings", ["status", "created_at"])

    # Гарантия на уровне БД: на одном посту нет пересекающихся активных записей.
    # Интервалы полуоткрытые [start, end): запись 10:00–10:30 и 10:30–11:00 не конфликтуют.
    op.execute(
        """
        ALTER TABLE bookings ADD CONSTRAINT ex_bookings_no_overlap
        EXCLUDE USING gist (
            work_bay_id WITH =,
            tstzrange(start_time, end_time) WITH &&
        ) WHERE (status IN ('pending', 'confirmed'))
        """
    )


def downgrade() -> None:
    op.drop_table("bookings")
    op.drop_table("schedule_exceptions")
    op.drop_table("schedule_rules")
    op.drop_table("services")
    op.drop_table("work_bays")
    op.drop_table("organizations")
    # Расширение btree_gist намеренно не удаляем: оно может использоваться другими схемами.
