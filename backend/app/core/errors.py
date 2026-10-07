"""Доменные ошибки. В HTTP-коды их превращают обработчики в main.py."""


class DomainError(Exception):
    status_code = 400
    code = "domain_error"

    def __init__(self, message: str | None = None) -> None:
        super().__init__(message or self.__class__.__name__)
        self.message = message or self.__class__.__name__


class NotFound(DomainError):
    status_code = 404
    code = "not_found"


class SlotUnavailable(DomainError):
    status_code = 409
    code = "slot_unavailable"


class InvalidTransition(DomainError):
    status_code = 409
    code = "invalid_transition"


class Conflict(DomainError):
    status_code = 409
    code = "conflict"


class DuplicateBooking(DomainError):
    """У клиента (по телефону) уже есть активная запись, пересекающаяся с новой."""

    status_code = 409
    code = "duplicate_booking"


class TooManyBookings(DomainError):
    status_code = 409
    code = "too_many_bookings"


class OrgDailyLimit(DomainError):
    """Суточный лимит записей из виджета на одно СТО (защита расписания от флуда)."""

    status_code = 409
    code = "org_daily_limit"


class BayHasActiveBookings(DomainError):
    status_code = 409
    code = "bay_has_active_bookings"


class Unauthorized(DomainError):
    status_code = 401
    code = "unauthorized"


class Forbidden(DomainError):
    status_code = 403
    code = "forbidden"


class InvalidRequest(DomainError):
    status_code = 422
    code = "invalid_request"
