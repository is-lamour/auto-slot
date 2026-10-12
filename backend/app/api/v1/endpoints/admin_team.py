"""Команда: сотрудники, приглашения, должности и права, увольнение. Право team:manage (у OWNER есть всегда)."""

import uuid

from fastapi import APIRouter, Depends, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AdminPrincipal, require_permission
from app.core.permissions import TEAM_MANAGE
from app.core.database import get_session
from app.schemas.team import (
    InviteCreated,
    InviteLink,
    ResetPasswordLink,
    TeamInviteCreate,
    TeamOut,
    UserOut,
    UserUpdate,
)
from app.services import auth_service, team_service

router = APIRouter(prefix="/admin/team", tags=["admin: team"])
require_team = require_permission(TEAM_MANAGE)


@router.get("", response_model=TeamOut, summary="Сотрудники и действующие приглашения в зоне владельца")
async def get_team(
    principal: AdminPrincipal = Depends(require_team), session: AsyncSession = Depends(get_session)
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
    principal: AdminPrincipal = Depends(require_team),
    session: AsyncSession = Depends(get_session),
) -> InviteCreated:
    invite, token = await team_service.create_invite(
        session,
        principal,
        role=payload.role,
        organization_id=payload.organization_id,
        phone=payload.phone,
        full_name=payload.full_name,
        title=payload.title,
        permissions=payload.permissions,
    )
    await session.commit()
    return InviteCreated(id=invite.id, invite_url=auth_service.build_invite_url(token), expires_at=invite.expires_at)


@router.delete("/invites/{invite_id}", status_code=204, summary="Отозвать неиспользованное приглашение")
async def revoke_invite(
    invite_id: uuid.UUID,
    principal: AdminPrincipal = Depends(require_team),
    session: AsyncSession = Depends(get_session),
) -> Response:
    await team_service.revoke_invite(session, principal, invite_id)
    await session.commit()
    return Response(status_code=204)


@router.patch(
    "/users/{user_id}",
    response_model=UserOut,
    summary="Уволить / восстановить, сменить должность и права; сессия и права действуют сразу",
)
async def update_user(
    user_id: uuid.UUID,
    payload: UserUpdate,
    principal: AdminPrincipal = Depends(require_team),
    session: AsyncSession = Depends(get_session),
) -> UserOut:
    user = await team_service.update_user(session, principal, user_id, payload)
    await session.commit()
    names = await team_service.org_names(session, {user.organization_id})
    return team_service.user_out(user, names)


@router.get(
    "/invites/{invite_id}/link",
    response_model=InviteLink,
    summary="Повторно показать ссылку живого приглашения (если её потеряли)",
    responses={409: {"description": "Ссылку восстановить нельзя — перевыпустите приглашение"}},
)
async def get_invite_link(
    invite_id: uuid.UUID,
    principal: AdminPrincipal = Depends(require_team),
    session: AsyncSession = Depends(get_session),
) -> InviteLink:
    invite, token = await team_service.invite_link(session, principal, invite_id)
    return InviteLink(invite_url=auth_service.build_invite_url(token), expires_at=invite.expires_at)


@router.post(
    "/invites/{invite_id}/reissue",
    response_model=InviteCreated,
    status_code=201,
    summary="Сгенерировать новую ссылку приглашения: прежняя перестаёт работать, срок начинается заново",
)
async def reissue_invite(
    invite_id: uuid.UUID,
    principal: AdminPrincipal = Depends(require_team),
    session: AsyncSession = Depends(get_session),
) -> InviteCreated:
    invite, token = await team_service.reissue_invite(session, principal, invite_id)
    await session.commit()
    return InviteCreated(id=invite.id, invite_url=auth_service.build_invite_url(token), expires_at=invite.expires_at)


@router.post(
    "/users/{user_id}/reset-password-link",
    response_model=ResetPasswordLink,
    status_code=201,
    summary="Одноразовая ссылка сброса пароля сотрудника (24 часа); передайте её сотруднику лично",
    responses={409: {"description": "Сотрудник уволен"}},
)
async def create_reset_password_link(
    user_id: uuid.UUID,
    principal: AdminPrincipal = Depends(require_team),
    session: AsyncSession = Depends(get_session),
) -> ResetPasswordLink:
    url, expires_at = await team_service.reset_password_link(session, principal, user_id)
    await session.commit()
    return ResetPasswordLink(reset_url=url, expires_at=expires_at)


@router.delete(
    "/users/{user_id}",
    status_code=204,
    summary="Удалить сотрудника навсегда (не владельца); записи клиентов остаются, телефон освобождается",
)
async def delete_user(
    user_id: uuid.UUID,
    principal: AdminPrincipal = Depends(require_team),
    session: AsyncSession = Depends(get_session),
) -> Response:
    await team_service.delete_user(session, principal, user_id)
    await session.commit()
    return Response(status_code=204)
