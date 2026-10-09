"""Витрина сети: /b/<company-slug> показывает карточки филиалов. Филиалы по-прежнему открываются по своим slug."""

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.errors import NotFound
from app.core.rate_limit import rate_limit
from app.models import Company, Organization
from app.schemas.public import BranchPublic, CompanyPublic

router = APIRouter(prefix="/public-companies", tags=["public"])


@router.get(
    "/{slug}",
    response_model=CompanyPublic,
    summary="Сеть и её активные филиалы (витрина выбора филиала)",
    responses={404: {"description": "Нет такой сети, у неё не задан slug или нет ни одного активного филиала"}},
    dependencies=[Depends(rate_limit("public_company", limit=60, window_seconds=60))],
)
async def get_company(slug: str, session: AsyncSession = Depends(get_session)) -> CompanyPublic:
    company = await session.scalar(select(Company).where(Company.slug == slug))
    if company is None:
        raise NotFound("Сеть не найдена")
    branches = list(
        await session.scalars(
            select(Organization)
            .where(Organization.company_id == company.id, Organization.is_active.is_(True))
            .order_by(Organization.created_at, Organization.name)
        )
    )
    if not branches:
        # Сеть без действующих филиалов неотличима от несуществующей
        raise NotFound("Сеть не найдена")
    return CompanyPublic(
        name=company.name,
        slug=company.slug or slug,
        branches=[
            BranchPublic(
                name=b.name,
                slug=b.slug,
                address=b.address,
                city=b.city,
                phone=b.phone,
                online_booking=b.telegram_chat_id is not None,
            )
            for b in branches
        ],
    )
