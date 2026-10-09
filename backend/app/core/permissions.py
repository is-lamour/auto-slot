"""Права сотрудников (capabilities). OWNER и вход через Telegram старой схемы имеют все права автоматически."""

BOOKINGS_READ = "bookings:read"
BOOKINGS_WRITE = "bookings:write"
BOOKINGS_CANCEL = "bookings:cancel"
CLIENTS_VIEW_PHONE = "clients:view_phone"
SERVICES_MANAGE = "services:manage"
BAYS_MANAGE = "bays:manage"
SCHEDULE_MANAGE = "schedule:manage"
TEAM_MANAGE = "team:manage"

ALL_PERMISSIONS: tuple[str, ...] = (
    BOOKINGS_READ,
    BOOKINGS_WRITE,
    BOOKINGS_CANCEL,
    CLIENTS_VIEW_PHONE,
    SERVICES_MANAGE,
    BAYS_MANAGE,
    SCHEDULE_MANAGE,
    TEAM_MANAGE,
)

# Пресеты интерфейса «Команда» (зеркалятся в frontend/src/lib/adminAccess.ts)
PRESET_MANAGER: tuple[str, ...] = (
    BOOKINGS_READ,
    BOOKINGS_WRITE,
    BOOKINGS_CANCEL,
    CLIENTS_VIEW_PHONE,
    SERVICES_MANAGE,
    BAYS_MANAGE,
    SCHEDULE_MANAGE,
)
PRESET_MASTER: tuple[str, ...] = (BOOKINGS_READ, BOOKINGS_WRITE)

# Права по умолчанию, если приглашение пришло без списка (старые клиенты API) и бэкфилл миграции 0015:
# поведение уже существующих MANAGER и MASTER не меняется (отмена и телефоны клиентов у них были)
LEGACY_BY_ROLE: dict[str, tuple[str, ...]] = {
    "MANAGER": PRESET_MANAGER,
    "MASTER": (BOOKINGS_READ, BOOKINGS_WRITE, BOOKINGS_CANCEL, CLIENTS_VIEW_PHONE),
}

# Какое право нужно для перехода записи в статус (подтвердить/завершить — запись, отменить/отклонить — отмена)
STATUS_PERMISSION = {
    "confirmed": BOOKINGS_WRITE,
    "completed": BOOKINGS_WRITE,
    "cancelled": BOOKINGS_CANCEL,
    "rejected": BOOKINGS_CANCEL,
}


def normalize_permissions(values: list[str] | tuple[str, ...]) -> list[str]:
    """Только известные права, без дублей, в каноническом порядке. Неизвестное право — ValueError."""
    unknown = sorted(set(values) - set(ALL_PERMISSIONS))
    if unknown:
        raise ValueError(f"Неизвестные права: {', '.join(unknown)}")
    return [p for p in ALL_PERMISSIONS if p in set(values)]


def default_permissions(role: str) -> list[str]:
    return list(LEGACY_BY_ROLE.get(role, ()))
