import datetime as dt
import uuid
from zoneinfo import ZoneInfo

from fastapi import APIRouter, BackgroundTasks, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AdminPrincipal, get_current_admin, get_principal, require_permission
from app.core.database import get_session
from app.core.errors import InvalidRequest
from app.core.permissions import BOOKINGS_READ, BOOKINGS_WRITE, CLIENTS_VIEW_PHONE, STATUS_PERMISSION
from app.core.phone import mask_phone
from app.models import Booking, BookingStatus, Organization
from app.schemas.admin import AdminBooking, BayRef, BookingStatusUpdate, QuickBookingCreate, ServiceRef
from app.services import booking_service
from app.services.telegram_service import telegram

# Все роуты требуют входа и работают только в скоупе СТО из токена
router = APIRouter(prefix="/admin", tags=["admin"], dependencies=[Depends(get_current_admin)])

MAX_RANGE_DAYS = 93


def _to_admin_booking(booking: Booking, tz: ZoneInfo, *, show_phone: bool = True) -> AdminBooking:
    # Без права clients:view_phone настоящий номер из API не уходит: на клиенте остаётся только маска
    phone = booking.client_phone
    hidden = bool(phone) and not show_phone
    return AdminBooking(
        id=booking.id,
        status=booking.status,
        source=booking.source,
        start_time=booking.start_time.astimezone(tz),
        end_time=booking.end_time.astimezone(tz),
        # Название, цена и длительность — снимок на момент записи, а не текущий прайс
        service=ServiceRef(
            id=booking.service_id,
            name=booking.service_name,
            price=booking.price,
            duration_minutes=booking.duration_min,
        ),
        currency=booking.currency,  # type: ignore[arg-type]
        work_bay=BayRef.model_validate(booking.work_bay),
        client_name=booking.client_name,
        client_phone=mask_phone(phone) if hidden and phone else phone,
        client_phone_hidden=hidden,
        car_brand_model=booking.car_brand_model,
        car_plate=booking.car_plate,
        comment=booking.comment,
        created_at=booking.created_at,
    )


@router.get("/bookings", response_model=list[AdminBooking], summary="Записи за период (календарь)")
async def list_bookings(
    from_date: dt.date = Query(description="Начало периода включительно, дата в часовом поясе СТО"),
    to_date: dt.date = Query(description="Конец периода включительно"),
    work_bay_id: uuid.UUID | None = Query(default=None),
    status: list[BookingStatus] | None = Query(default=None, description="Можно повторять; без — все статусы"),
    principal: AdminPrincipal = Depends(require_permission(BOOKINGS_READ)),
    session: AsyncSession = Depends(get_session),
) -> list[AdminBooking]:
    org = principal.org
    if to_date < from_date:
        raise InvalidRequest("to_date не может быть раньше from_date")
    if (to_date - from_date).days >= MAX_RANGE_DAYS:
        raise InvalidRequest(f"Период не может быть длиннее {MAX_RANGE_DAYS} дней")
    bookings = await booking_service.list_bookings(
        session, org, from_date=from_date, to_date=to_date, work_bay_id=work_bay_id, statuses=status
    )
    tz = ZoneInfo(org.timezone)
    show_phone = principal.has(CLIENTS_VIEW_PHONE)
    return [_to_admin_booking(b, tz, show_phone=show_phone) for b in bookings]


@router.post(
    "/bookings/quick",
    response_model=AdminBooking,
    status_code=201,
    summary="Quick Booking: запись, созданная мастером (сразу confirmed)",
)
async def quick_booking(
    payload: QuickBookingCreate,
    principal: AdminPrincipal = Depends(require_permission(BOOKINGS_WRITE)),
    session: AsyncSession = Depends(get_session),
) -> AdminBooking:
    org = principal.org
    # Услуга проверяется в скоупе СТО: чужой service_id → 404
    service = await booking_service.get_active_service(session, org, payload.service_id)
    booking = await booking_service.create_manual_booking(
        session,
        org,
        service,
        day=payload.date,
        start_at=payload.time,
        work_bay_id=payload.work_bay_id,
        client_name=payload.client_name,
        client_phone=payload.client_phone,
        car_brand_model=payload.car_brand_model,
        car_plate=payload.car_plate,
        comment=payload.comment,
    )
    await session.commit()
    return _to_admin_booking(booking, ZoneInfo(org.timezone), show_phone=principal.has(CLIENTS_VIEW_PHONE))


@router.patch(
    "/bookings/{booking_id}/status",
    response_model=AdminBooking,
    summary="Сменить статус записи (confirmed / rejected / cancelled / completed)",
)
async def update_booking_status(
    booking_id: uuid.UUID,
    payload: BookingStatusUpdate,
    background: BackgroundTasks,
    principal: AdminPrincipal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
) -> AdminBooking:
    # Подтвердить и завершить — право записи, отменить и отклонить — право отмены
    principal.ensure(STATUS_PERMISSION.get(payload.status.value, BOOKINGS_WRITE))
    org = principal.org
    booking = await booking_service.transition_booking(
        session, booking_id, payload.status, organization_id=org.id
    )
    await session.commit()
    # Сообщение в Telegram должно отражать новый статус, иначе кнопки в нём устареют
    background.add_task(telegram.refresh_booking_message, booking.id)
    return _to_admin_booking(booking, ZoneInfo(org.timezone), show_phone=principal.has(CLIENTS_VIEW_PHONE))
