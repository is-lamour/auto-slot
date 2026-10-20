import datetime as dt
import uuid
from zoneinfo import ZoneInfo

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AdminPrincipal, get_current_admin, get_principal, require_permission
from app.core.database import get_session
from app.core.errors import ExportTooLarge, InvalidRequest
from app.core.permissions import BOOKINGS_READ, BOOKINGS_WRITE, CLIENTS_VIEW_PHONE, STATUS_PERMISSION
from app.core.phone import mask_phone
from app.core.rate_limit import rate_limit
from app.models import Booking, BookingStatus, Organization
from app.schemas.admin import AdminBooking, BayRef, BookingStatusUpdate, QuickBookingCreate, ServiceRef
from app.services import booking_service, export_service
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
    _validate_range(from_date, to_date)
    bookings = await booking_service.list_bookings(
        session, org, from_date=from_date, to_date=to_date, work_bay_id=work_bay_id, statuses=status
    )
    tz = ZoneInfo(org.timezone)
    show_phone = principal.has(CLIENTS_VIEW_PHONE)
    return [_to_admin_booking(b, tz, show_phone=show_phone) for b in bookings]


def _validate_range(from_date: dt.date, to_date: dt.date) -> None:
    if to_date < from_date:
        raise InvalidRequest("to_date не может быть раньше from_date")
    if (to_date - from_date).days >= MAX_RANGE_DAYS:
        raise InvalidRequest(f"Период не может быть длиннее {MAX_RANGE_DAYS} дней")


@router.get(
    "/bookings/export",
    response_class=Response,
    summary="Записи за период в Excel (XLSX)",
    dependencies=[Depends(rate_limit("admin_export", limit=10, window_seconds=60))],
    responses={200: {"content": {export_service.XLSX_MIME: {}}, "description": "Файл XLSX"}},
)
async def export_bookings(
    from_date: dt.date = Query(description="Начало периода включительно, дата в часовом поясе СТО"),
    to_date: dt.date = Query(description="Конец периода включительно (не длиннее 93 дней)"),
    work_bay_id: uuid.UUID | None = Query(default=None),
    status: list[BookingStatus] | None = Query(default=None, description="Можно повторять; без — все статусы"),
    lang: export_service.ExportLang = Query(default="ru", description="Язык заголовков и статусов в файле"),
    principal: AdminPrincipal = Depends(require_permission(BOOKINGS_READ)),
    session: AsyncSession = Depends(get_session),
) -> Response:
    """Те же записи, что GET /bookings, только активного филиала (СТО из сессии; id СТО в запросе нет).
    Телефоны без права clients:view_phone и в демо-сессии — маской, как на экране."""
    org = principal.org
    _validate_range(from_date, to_date)
    bookings = await booking_service.list_bookings(
        session, org, from_date=from_date, to_date=to_date, work_bay_id=work_bay_id, statuses=status,
        limit=export_service.EXPORT_MAX_ROWS + 1,
    )
    if len(bookings) > export_service.EXPORT_MAX_ROWS:
        raise ExportTooLarge(
            f"В выгрузке больше {export_service.EXPORT_MAX_ROWS} записей. Выберите период короче или меньше статусов"
        )
    tz = ZoneInfo(org.timezone)
    show_phone = principal.has(CLIENTS_VIEW_PHONE)
    rows = export_service.to_export_rows([_to_admin_booking(b, tz, show_phone=show_phone) for b in bookings], tz)
    meta = export_service.ExportMeta(
        org_name=org.name, org_slug=org.slug, from_date=from_date, to_date=to_date, lang=lang
    )
    # Всё нужное уже в примитивах: соединение возвращается в пул до сборки файла, а не после отправки ответа.
    # close(), а не rollback(): rollback пометил бы объекты устаревшими, и обращение к ним полезло бы в БД
    await session.close()
    content = await export_service.build_bookings_xlsx_async(rows, meta)
    return Response(
        content=content,
        media_type=export_service.XLSX_MIME,
        headers={
            "Content-Disposition": export_service.content_disposition(export_service.export_filename(meta)),
            # В файле имена и телефоны клиентов: ни браузер, ни прокси не должны его кэшировать
            "Cache-Control": "no-store",
        },
    )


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
