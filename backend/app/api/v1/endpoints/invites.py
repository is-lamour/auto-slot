"""Публичные эндпоинты приглашений: посмотреть, куда зовут, и зарегистрироваться."""

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.rate_limit import rate_limit
from app.schemas.admin import AccessToken, InviteAccept, InvitePreview, InviteToken
from app.services import auth_service

# Токен в теле POST, а не в URL: query-строки попадают в логи прокси и превью мессенджеров
router = APIRouter(
    prefix="/invites",
    tags=["invites"],
    dependencies=[Depends(rate_limit("invites", limit=20, window_seconds=60))],
)


@router.post(
    "/preview",
    response_model=InvitePreview,
    summary="Куда и в какой роли приглашают (токен не расходуется)",
    responses={404: {"description": "Ссылка недействительна, просрочена или уже использована (code=invalid_invite)"}},
)
async def preview(payload: InviteToken, session: AsyncSession = Depends(get_session)) -> InvitePreview:
    return await auth_service.preview_invite(session, payload.token)


@router.post(
    "/accept",
    response_model=AccessToken,
    status_code=201,
    summary="Зарегистрироваться по приглашению: создаёт сотрудника, гасит ссылку и сразу выдаёт JWT",
    responses={
        404: {"description": "Ссылка недействительна (code=invalid_invite)"},
        409: {"description": "Номер уже зарегистрирован (code=phone_already_registered)"},
    },
)
async def accept(payload: InviteAccept, session: AsyncSession = Depends(get_session)) -> AccessToken:
    user = await auth_service.accept_invite(
        session, token=payload.token, full_name=payload.full_name, phone=payload.phone, password=payload.password
    )
    await session.commit()
    token, expires_in = auth_service.token_for_user(user)
    return AccessToken(access_token=token, expires_in=expires_in)
