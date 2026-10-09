"""Команда: список сотрудников, приглашения, увольнение. Только OWNER."""

import uuid

from fastapi import APIRouter, Depends, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AdminPrincipal, require_owner
from app.core.database import get_session
from app.schemas.team import InviteCreated, TeamOut, TeamInviteCreate, UserActiveUpdate, UserOut
from app.services import auth_service, team_service

router = APIRouter(prefix="/admin/team", tags=["admin: team"])


@router.get("", response_model=TeamOut, summary="Сотрудники и действующие приглашения в зоне владельца")
async def get_team(
    principal: AdminPrincipal = Depends(require_owner), session: AsyncSession = Depends(get_session)
) -> TeamOut:
    return await team_service.list_team(session, principal)


@router.post(
    "/invites",
    response_model=InviteCreated,
    status_code=201,
    summary="Пригласить менеджера или мастера в филиал (одноразовая ссылка на 48 часов)",
)
async def create_invite(
    payload: TeamInviteCreate,
    principal: AdminPrincipal = Depends(require_owner),
    session: AsyncSession = Depends(get_session),
) -> InviteCreated:
    invite, token = await team_service.create_invite(
        session,
        principal,
        role=payload.role,
        organization_id=payload.organization_id,
        phone=payload.phone,
        full_name=payload.full_name,
    )
    await session.commit()
    return InviteCreated(id=invite.id, invite_url=auth_service.build_invite_url(token), expires_at=invite.expires_at)


@router.delete("/invites/{invite_id}", status_code=204, summary="Отозвать неиспользованное приглашение")
async def revoke_invite(
    invite_id: uuid.UUID,
    principal: AdminPrincipal = Depends(require_owner),
    session: AsyncSession = Depends(get_session),
) -> Response:
    await team_service.revoke_invite(session, principal, invite_id)
    await session.commit()
    return Response(status_code=204)


@router.patch(
    "/users/{user_id}",
    response_model=UserOut,
    summary="Уволить (is_active=false) или восстановить сотрудника; сессия отзывается сразу",
)
async def update_user(
    user_id: uuid.UUID,
    payload: UserActiveUpdate,
    principal: AdminPrincipal = Depends(require_owner),
    session: AsyncSession = Depends(get_session),
) -> UserOut:
    user = await team_service.set_user_active(session, principal, user_id, payload.is_active)
    await session.commit()
    names = await team_service.org_names(session, {user.organization_id})
    return team_service.user_out(user, names)
