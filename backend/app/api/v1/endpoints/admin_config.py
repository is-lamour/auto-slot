"""Админ-эндпоинты настройки СТО: посты, услуги, профиль/тема, расписание.

Права (permissions): списки постов и услуг читает любой, кто работает с записями или управляет ими (сетка записей
и Quick Booking без них не работают); изменения — services:manage, bays:manage, schedule:manage;
профиль и настройки СТО — только OWNER."""

import uuid

from fastapi import APIRouter, Depends, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_admin, require_owner, require_permission
from app.core.permissions import (
    BAYS_MANAGE,
    BOOKINGS_CANCEL,
    BOOKINGS_READ,
    BOOKINGS_WRITE,
    SCHEDULE_MANAGE,
    SERVICES_MANAGE,
)
from app.core.database import get_session
from app.models import Organization
from app.schemas.admin_config import (
    BayCreate,
    BayOut,
    BayUpdate,
    ExceptionCreate,
    ExceptionOut,
    OrganizationOut,
    OrganizationUpdate,
    ScheduleOut,
    ScheduleUpdate,
    ServiceCreate,
    ServiceOut,
    ServiceUpdate,
    ThemeOut,
)
from app.services import admin_service, organization_service

router = APIRouter(prefix="/admin", tags=["admin: settings"], dependencies=[Depends(get_current_admin)])


# ─────────────────────────────── посты ───────────────────────────────


@router.get(
    "/work-bays",
    response_model=list[BayOut],
    summary="Посты: активные и архивные",
    dependencies=[Depends(require_permission(BOOKINGS_READ, BOOKINGS_WRITE, BOOKINGS_CANCEL, BAYS_MANAGE))],
)
async def list_work_bays(
    org: Organization = Depends(get_current_admin), session: AsyncSession = Depends(get_session)
) -> list[BayOut]:
    return [BayOut.model_validate(b) for b in await admin_service.list_bays(session, org)]


@router.post("/work-bays", response_model=BayOut, status_code=201, summary="Добавить пост", dependencies=[Depends(require_permission(BAYS_MANAGE))])
async def create_work_bay(
    payload: BayCreate,
    org: Organization = Depends(get_current_admin),
    session: AsyncSession = Depends(get_session),
) -> BayOut:
    bay = await admin_service.create_bay(session, org, payload)
    await session.commit()
    return BayOut.model_validate(bay)


@router.patch(
    "/work-bays/{bay_id}",
    response_model=BayOut,
    summary="Переименовать / изменить порядок / отключить пост",
    dependencies=[Depends(require_permission(BAYS_MANAGE))],
    responses={409: {"description": "Пост с активными будущими записями нельзя отключить (code=bay_has_active_bookings)"}},
)
async def update_work_bay(
    bay_id: uuid.UUID,
    payload: BayUpdate,
    org: Organization = Depends(get_current_admin),
    session: AsyncSession = Depends(get_session),
) -> BayOut:
    bay = await admin_service.update_bay(session, org, bay_id, payload)
    await session.commit()
    return BayOut.model_validate(bay)


# ─────────────────────────────── услуги ───────────────────────────────


@router.get(
    "/services",
    response_model=list[ServiceOut],
    summary="Услуги: активные и скрытые",
    dependencies=[Depends(require_permission(BOOKINGS_READ, BOOKINGS_WRITE, BOOKINGS_CANCEL, SERVICES_MANAGE))],
)
async def list_services(
    org: Organization = Depends(get_current_admin), session: AsyncSession = Depends(get_session)
) -> list[ServiceOut]:
    return [ServiceOut.model_validate(s) for s in await admin_service.list_services(session, org)]


@router.post("/services", response_model=ServiceOut, status_code=201, summary="Добавить услугу", dependencies=[Depends(require_permission(SERVICES_MANAGE))])
async def create_service(
    payload: ServiceCreate,
    org: Organization = Depends(get_current_admin),
    session: AsyncSession = Depends(get_session),
) -> ServiceOut:
    service = await admin_service.create_service(session, org, payload)
    await session.commit()
    return ServiceOut.model_validate(service)


@router.patch(
    "/services/{service_id}",
    response_model=ServiceOut,
    summary="Изменить услугу / скрыть (is_active=false)",
    dependencies=[Depends(require_permission(SERVICES_MANAGE))],
)
async def update_service(
    service_id: uuid.UUID,
    payload: ServiceUpdate,
    org: Organization = Depends(get_current_admin),
    session: AsyncSession = Depends(get_session),
) -> ServiceOut:
    service = await admin_service.update_service(session, org, service_id, payload)
    await session.commit()
    return ServiceOut.model_validate(service)


# ─────────────────────────────── организация ───────────────────────────────


def _to_organization_out(org: Organization) -> OrganizationOut:
    return OrganizationOut(
        id=org.id,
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
        slot_step_minutes=org.slot_step_minutes,
        min_lead_minutes=org.min_lead_minutes,
        pending_timeout_minutes=org.pending_timeout_minutes,
        pending_timeout_action=org.pending_timeout_action,  # type: ignore[arg-type]
        theme=ThemeOut(
            brand=org.theme_brand,
            radius=org.theme_radius,  # type: ignore[arg-type]
            logo_url=org.logo_url,
            banner_url=org.banner_url,
        ),
    )


@router.get(
    "/organization", response_model=OrganizationOut, summary="Профиль, настройки записи и оформление", dependencies=[Depends(require_owner)]
)
async def get_organization(
    org: Organization = Depends(get_current_admin), session: AsyncSession = Depends(get_session)
) -> OrganizationOut:
    await organization_service.load_images(session, org)
    return _to_organization_out(org)


@router.patch(
    "/organization", response_model=OrganizationOut, summary="Изменить профиль / настройки / тему", dependencies=[Depends(require_owner)]
)
async def update_organization(
    payload: OrganizationUpdate,
    org: Organization = Depends(get_current_admin),
    session: AsyncSession = Depends(get_session),
) -> OrganizationOut:
    await admin_service.update_organization(session, org, payload)
    await session.commit()
    await organization_service.load_images(session, org)
    return _to_organization_out(org)


# ─────────────────────────────── расписание ───────────────────────────────


async def _schedule_out(session: AsyncSession, org: Organization) -> ScheduleOut:
    return ScheduleOut(
        timezone=org.timezone,
        days=await admin_service.get_week(session, org),
        exceptions=[ExceptionOut.model_validate(e) for e in await admin_service.list_exceptions(session, org)],
    )


@router.get(
    "/schedule", response_model=ScheduleOut, summary="Недельный график и будущие исключения", dependencies=[Depends(require_permission(SCHEDULE_MANAGE))]
)
async def get_schedule(
    org: Organization = Depends(get_current_admin), session: AsyncSession = Depends(get_session)
) -> ScheduleOut:
    return await _schedule_out(session, org)


@router.put(
    "/schedule",
    response_model=ScheduleOut,
    summary="Заменить недельный график целиком (7 дней; несколько окон в день = перерыв)",
    dependencies=[Depends(require_permission(SCHEDULE_MANAGE))],
)
async def replace_schedule(
    payload: ScheduleUpdate,
    org: Organization = Depends(get_current_admin),
    session: AsyncSession = Depends(get_session),
) -> ScheduleOut:
    await admin_service.replace_week(session, org, payload)
    await session.commit()
    return await _schedule_out(session, org)


@router.post(
    "/schedule/exceptions",
    response_model=ExceptionOut,
    status_code=201,
    summary="Выходной или разовая рабочая смена на дату",
    dependencies=[Depends(require_permission(SCHEDULE_MANAGE))],
)
async def create_schedule_exception(
    payload: ExceptionCreate,
    org: Organization = Depends(get_current_admin),
    session: AsyncSession = Depends(get_session),
) -> ExceptionOut:
    exception = await admin_service.create_exception(session, org, payload)
    await session.commit()
    return ExceptionOut.model_validate(exception)


@router.delete(
    "/schedule/exceptions/{exception_id}", status_code=204, summary="Удалить исключение", dependencies=[Depends(require_permission(SCHEDULE_MANAGE))]
)
async def delete_schedule_exception(
    exception_id: uuid.UUID,
    org: Organization = Depends(get_current_admin),
    session: AsyncSession = Depends(get_session),
) -> Response:
    await admin_service.delete_exception(session, org, exception_id)
    await session.commit()
    return Response(status_code=204)
