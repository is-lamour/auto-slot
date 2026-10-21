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


class SlugAlreadyExists(Conflict):
    """Адрес страницы записи уже занят другим СТО."""

    code = "slug_already_exists"


class ReservedSlug(DomainError):
    """slug совпадает со служебным путём сайта или API."""

    status_code = 422
    code = "reserved_slug"


class CompanyHasBranches(Conflict):
    """Сеть нельзя удалить, пока к ней привязаны СТО."""

    code = "company_has_branches"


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


class OnlineBookingUnavailable(DomainError):
    """СТО не принимает записи из виджета: Telegram не привязан, заявку никто бы не увидел."""

    status_code = 409
    code = "online_booking_unavailable"


class RateLimited(DomainError):
    """Слишком частые запросы с одного IP. retry_after — через сколько секунд повторить (заголовок Retry-After)."""

    status_code = 429
    code = "rate_limited"

    def __init__(self, message: str, retry_after: float) -> None:
        super().__init__(message)
        self.headers = {"Retry-After": str(int(retry_after) + 1)}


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


class ConsentRequired(DomainError):
    """Клиент не отметил согласие на обработку персональных данных — без него запись не принимается."""

    status_code = 422
    code = "consent_required"


class ExportTooLarge(DomainError):
    """В выгрузке Excel больше записей, чем допускает export_service.EXPORT_MAX_ROWS: нужно сузить период."""

    status_code = 422
    code = "export_too_large"


class InvalidInvite(DomainError):
    """Приглашение не найдено, просрочено или уже использовано (причину наружу не раскрываем)."""

    status_code = 404
    code = "invalid_invite"


class InvalidResetLink(DomainError):
    """Ссылка сброса пароля не найдена, просрочена, уже использована или сотрудник отключён."""

    status_code = 404
    code = "invalid_reset_link"


class PhoneAlreadyRegistered(Conflict):
    code = "phone_already_registered"
