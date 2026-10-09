"""Сети СТО (companies) и операции суперадмина над владельцами."""

import uuid

from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import InvalidRequest, NotFound, SlugAlreadyExists
from app.models import Company, Invite, Organization, User, UserRole
from app.schemas.superadmin import CompanyPatch
from app.services import auth_service, organization_service


async def create_company(session: AsyncSession, *, name: str, slug: str | None) -> Company:
    if slug is not None:
        organization_service.ensure_slug_allowed(slug)
        await organization_service.lock_slug_namespace(session)
        await organization_service.ensure_slug_free(session, slug)
    company = Company(name=name, slug=slug)
    session.add(company)
    try:
        await session.flush()
    except IntegrityError:
        await session.rollback()
        raise SlugAlreadyExists("Такой адрес уже занят сетью СТО") from None
    return company


async def update_company(session: AsyncSession, company: Company, data: CompanyPatch) -> Company:
    changes = data.model_dump(exclude_unset=True)
    new_slug = changes.get("slug")
    if new_slug is not None and new_slug != company.slug:
        organization_service.ensure_slug_allowed(new_slug)
        await organization_service.lock_slug_namespace(session)
        await organization_service.ensure_slug_free(session, new_slug, exclude_company_id=company.id)
    for field, value in changes.items():
        setattr(company, field, value)
    try:
        await session.flush()
    except IntegrityError:
        await session.rollback()
        raise SlugAlreadyExists("Такой адрес уже занят сетью СТО") from None
    return company


async def get_company(session: AsyncSession, company_id: uuid.UUID) -> Company:
    return await organization_service.get_company(session, company_id)


async def branch_counts(session: AsyncSession) -> dict[uuid.UUID, int]:
    rows = await session.execute(
        select(Organization.company_id, func.count())
        .where(Organization.company_id.is_not(None))
        .group_by(Organization.company_id)
    )
    return {company_id: count for company_id, count in rows}


async def company_names(session: AsyncSession) -> dict[uuid.UUID, str]:
    return {row.id: row.name for row in await session.execute(select(Company.id, Company.name))}


async def issue_owner_invite(
    session: AsyncSession,
    *,
    company_id: uuid.UUID | None,
    organization_id: uuid.UUID | None,
    phone: str | None,
    full_name: str | None,
) -> tuple[Invite, str]:
    """Приглашение владельца: всей сети (только company_id) или одного СТО (organization_id)."""
    if company_id is None and organization_id is None:
        raise InvalidRequest("Укажите сеть (company_id) или СТО (organization_id)")
    if organization_id is not None:
        org = await session.get(Organization, organization_id)
        if org is None:
            raise NotFound("СТО не найдено")
        if company_id is not None and org.company_id != company_id:
            raise InvalidRequest("Это СТО не входит в указанную сеть")
        company_id = org.company_id
    else:
        await get_company(session, company_id)  # type: ignore[arg-type]
    return await auth_service.issue_invite(
        session,
        role=UserRole.OWNER,
        company_id=company_id,
        organization_id=organization_id,
        phone=phone,
        full_name=full_name,
    )


async def revoke_invite(session: AsyncSession, invite_id: uuid.UUID) -> None:
    deleted = await session.execute(
        delete(Invite).where(Invite.id == invite_id, Invite.used_at.is_(None)).returning(Invite.id)
    )
    if deleted.first() is None:
        raise NotFound("Приглашение не найдено")


async def set_user_active(session: AsyncSession, user_id: uuid.UUID, is_active: bool) -> User:
    user = await session.get(User, user_id)
    if user is None:
        raise NotFound("Пользователь не найден")
    user.is_active = is_active
    await session.flush()
    return user
