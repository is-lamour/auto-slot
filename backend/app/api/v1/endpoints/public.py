import datetime as dt
import logging
import uuid
from zoneinfo import ZoneInfo

from fastapi import APIRouter, BackgroundTasks, Depends, Header, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.errors import ConsentRequired, InvalidRequest, NotFound
from app.core.rate_limit import rate_limit
from app.models import Booking
from app.schemas.admin_config import decode_image
from app.schemas.public import (
    BookingCreate,
    BookingCreated,
    BookingPublic,
    DaySlots,
    OrganizationPublic,
    ServicePublic,
    SlotsRangeResponse,
    SlotsResponse,
    ThemePublic,
)
from app.services import booking_service, organization_service
from app.services.telegram_service import telegram

log = logging.getLogger(__name__)
router = APIRouter(prefix="/public/{slug}", tags=["public"])

# Сколько дней подряд отдаёт /slots/range: одна «страница» ленты дат виджета
MAX_RANGE_DAYS = 7


def _booking_public(booking: Booking) -> BookingPublic:
    tz = ZoneInfo(booking.organization.timezone)
    return BookingPublic(
        id=booking.id,
        status=booking.status,
        start_time=booking.start_time.astimezone(tz),
        end_time=booking.end_time.astimezone(tz),
        # Снимок на момент записи, а не текущий прайс
        service_name=booking.service_name,
        service_price=booking.price,
        currency=booking.currency,  # type: ignore[arg-type]
        organization_name=booking.organization.name,
        organization_address=booking.organization.address,
        organization_phone=booking.organization.phone,
        car_brand_model=booking.car_brand_model,
        car_plate=booking.car_plate,
    )


@router.get(
    "",
    response_model=OrganizationPublic,
    summary="СТО и список активных услуг",
    dependencies=[Depends(rate_limit("public_org", limit=60, window_seconds=60))],
)
async def get_organization(slug: str, session: AsyncSession = Depends(get_session)) -> OrganizationPublic:
    org = await organization_service.get_public_by_slug(session, slug)
    logo_url, banner_url = await organization_service.public_image_urls(session, org)
    services = await booking_service.get_active_services(session, org)
    return OrganizationPublic(
        name=org.name,
        slug=org.slug,
        phone=org.phone,
        address=org.address,
        city=org.city,
        timezone=org.timezone,
        currency=org.currency,  # type: ignore[arg-type]
        extra_phone=org.extra_phone,
        whatsapp=org.whatsapp,
        instagram=org.instagram,
        website=org.website,
        auto_confirm=org.auto_confirm,
        online_booking=org.telegram_chat_id is not None,
        services=[ServicePublic.model_validate(s) for s in services],
        theme=ThemePublic(brand=org.theme_brand, radius=org.theme_radius, logoUrl=logo_url, bannerUrl=banner_url),
    )


# Ссылка на картинку несёт ?v=<хэш>, поэтому новая картинка — новый адрес, а сутки кэша старую не держат
IMAGE_CACHE_CONTROL = "public, max-age=86400"


def _etag_matches(if_none_match: str | None, etag: str) -> bool:
    """If-None-Match: список тегов через запятую, слабые (W/) сравниваются как сильные, * — любой."""
    if not if_none_match:
        return False
    tags = {t.strip().removeprefix("W/") for t in if_none_match.split(",")}
    return "*" in tags or etag in tags


async def _image_response(
    slug: str, kind: organization_service.ImageKind, if_none_match: str | None, session: AsyncSession
) -> Response:
    org = await organization_service.get_public_by_slug(session, slug)
    digest = org.logo_hash if kind == "logo" else org.banner_hash
    if digest is None:  # картинки нет или это внешняя https-ссылка (её клиент грузит сам)
        raise NotFound("Картинка не найдена")
    etag = f'"{digest}"'
    headers = {"ETag": etag, "Cache-Control": IMAGE_CACHE_CONTROL}
    # Кэш браузера ещё свежий по содержимому: тяжёлую колонку не читаем вовсе
    if _etag_matches(if_none_match, etag):
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)
    value = await organization_service.load_image(session, org, kind)
    decoded = decode_image(value) if value else None
    if decoded is None:  # хэш есть только у data-URL; сюда не попасть без ручной правки БД
        raise NotFound("Картинка не найдена")
    media_type, content = decoded
    return Response(content=content, media_type=media_type, headers=headers)


_media_limit = rate_limit("public_media", limit=120, window_seconds=60)


@router.get(
    "/logo",
    summary="Логотип СТО (файл; ETag и кэш на сутки)",
    response_class=Response,
    responses={200: {"content": {"image/png": {}, "image/jpeg": {}, "image/webp": {}}}, 304: {}},
    dependencies=[Depends(_media_limit)],
)
async def get_logo(
    slug: str,
    if_none_match: str | None = Header(default=None),
    session: AsyncSession = Depends(get_session),
) -> Response:
    return await _image_response(slug, "logo", if_none_match, session)


@router.get(
    "/banner",
    summary="Баннер СТО (файл; ETag и кэш на сутки)",
    response_class=Response,
    responses={200: {"content": {"image/png": {}, "image/jpeg": {}, "image/webp": {}}}, 304: {}},
    dependencies=[Depends(_media_limit)],
)
async def get_banner(
    slug: str,
    if_none_match: str | None = Header(default=None),
    session: AsyncSession = Depends(get_session),
) -> Response:
    return await _image_response(slug, "banner", if_none_match, session)


@router.get(
    "/slots",
    response_model=SlotsResponse,
    summary="Свободное время старта на дату",
    dependencies=[Depends(rate_limit("slots", limit=60, window_seconds=60))],
)
async def get_slots(
    slug: str,
    date: dt.date = Query(description="Дата в часовом поясе СТО, YYYY-MM-DD"),
    service_id: uuid.UUID = Query(),
    session: AsyncSession = Depends(get_session),
) -> SlotsResponse:
    org = await organization_service.get_public_by_slug(session, slug)
    service = await booking_service.get_active_service(session, org, service_id)
    slots = await booking_service.list_slots(session, org, service, date)
    return SlotsResponse(date=date, service_id=service.id, timezone=org.timezone, slots=slots)


@router.get(
    "/slots/range",
    response_model=SlotsRangeResponse,
    summary="Свободное время старта сразу на несколько дней подряд (лента дат виджета)",
    # Лимитер общий с /slots (одно имя): неделя — один запрос, а не семь
    dependencies=[Depends(rate_limit("slots", limit=60, window_seconds=60))],
)
async def get_slots_range(
    slug: str,
    from_date: dt.date = Query(alias="from", description="Первый день, дата в часовом поясе СТО, YYYY-MM-DD"),
    days: int = Query(default=MAX_RANGE_DAYS, ge=1, le=MAX_RANGE_DAYS),
    service_id: uuid.UUID = Query(),
    session: AsyncSession = Depends(get_session),
) -> SlotsRangeResponse:
    org = await organization_service.get_public_by_slug(session, slug)
    service = await booking_service.get_active_service(session, org, service_id)
    by_day = await booking_service.list_slots_range(session, org, service, from_date, days)
    return SlotsRangeResponse(
        service_id=service.id,
        timezone=org.timezone,
        days=[DaySlots(date=day, slots=slots) for day, slots in by_day],
    )


@router.post(
    "/book",
    response_model=BookingCreated,
    status_code=201,
    summary="Создать запись",
    # 10/мин: за одним IP мобильного оператора — много разных клиентов. От флуда защищают
    # суточный лимит на СТО, лимиты на номер телефона и поле-ловушка
    dependencies=[Depends(rate_limit("book", limit=10, window_seconds=60))],
)
async def create_booking(
    slug: str,
    payload: BookingCreate,
    background: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
) -> BookingCreated:
    if payload.user_note and payload.user_note.strip():
        # Скрытое поле заполняют только боты. Отказ общий, без подсказки, что именно не так
        log.warning("Honeypot filled: booking for %s rejected", slug)
        raise InvalidRequest("Не удалось отправить запись. Позвоните в СТО")
    if not payload.consent:
        raise ConsentRequired("Подтвердите согласие на обработку персональных данных")
    org = await organization_service.get_public_by_slug(session, slug)
    service = await booking_service.get_active_service(session, org, payload.service_id)
    booking, token = await booking_service.create_booking(
        session,
        org,
        service,
        day=payload.date,
        start_at=payload.time,
        client_name=payload.client_name,
        client_phone=payload.client_phone,
        car_brand_model=payload.car_brand_model,
        car_plate=payload.car_plate,
        comment=payload.comment,
        consent_version=booking_service.CLIENT_CONSENT_VERSION,
    )
    await session.commit()  # коммитим ДО фоновой задачи: она читает запись своей сессией
    background.add_task(telegram.notify_new_booking, booking.id)
    return BookingCreated(**_booking_public(booking).model_dump(), manage_token=token)


@router.get(
    "/bookings/{token}",
    response_model=BookingPublic,
    summary="Талон клиента по секретной ссылке",
    dependencies=[Depends(rate_limit("ticket", limit=60, window_seconds=60))],
)
async def get_ticket(slug: str, token: str, session: AsyncSession = Depends(get_session)) -> BookingPublic:
    org = await organization_service.get_public_by_slug(session, slug)
    return _booking_public(await booking_service.get_booking_by_token(session, org, token))


@router.post(
    "/bookings/{token}/cancel",
    response_model=BookingPublic,
    summary="Клиент отменяет свою запись",
    dependencies=[Depends(rate_limit("ticket_cancel", limit=10, window_seconds=60))],
)
async def cancel_ticket(
    slug: str,
    token: str,
    background: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
) -> BookingPublic:
    org = await organization_service.get_public_by_slug(session, slug)
    booking = await booking_service.cancel_by_client(session, org, token)
    await session.commit()
    background.add_task(telegram.notify_client_cancelled, booking.id)
    return _booking_public(booking)
