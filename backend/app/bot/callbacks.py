import uuid

from aiogram.filters.callback_data import CallbackData

from app.models import BookingStatus


class BookingCb(CallbackData, prefix="bk"):
    """callback_data = 'bk:<action>:<uuid>' — 41 символ, лимит Telegram 64 байта."""

    action: str  # c=confirm, r=reject, x=cancel, d=done
    id: uuid.UUID


ACTION_TO_STATUS: dict[str, BookingStatus] = {
    "c": BookingStatus.CONFIRMED,
    "r": BookingStatus.REJECTED,
    "x": BookingStatus.CANCELLED,
    "d": BookingStatus.COMPLETED,
}

ACTION_TOAST: dict[BookingStatus, str] = {
    BookingStatus.CONFIRMED: "Запись подтверждена",
    BookingStatus.REJECTED: "Запись отклонена",
    BookingStatus.CANCELLED: "Запись отменена",
    BookingStatus.COMPLETED: "Отмечено как выполненное",
}
