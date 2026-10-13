from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.rate_limit import rate_limit
from app.services import demo_service

# Регистрируется ДО public.router: путь /public/demo-login не должен читаться как slug «demo-login»
router = APIRouter(prefix="/public", tags=["public"])


class DemoLoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: Literal["master", "owner"]


class DemoLoginResponse(BaseModel):
    login_url: str = Field(description="Относительный путь /admin/auth?token=…: открывается на том же сайте")
    expires_in_minutes: int = Field(description="Срок жизни одноразовой ссылки")


@router.post(
    "/demo-login",
    response_model=DemoLoginResponse,
    summary="Ссылка входа в демо-кабинет мастера или владельца (кнопки лендинга)",
    responses={
        404: {"description": "Демо-вход выключен (DEMO_LOGIN_ENABLED=false)"},
        503: {"description": "Демо-СТО не засеяно: нужен сид с профилем demo"},
    },
    # 20 запросов в минуту на IP: запас для стендов за одним NAT и защита от перебора и флуда
    dependencies=[Depends(rate_limit("demo_login", limit=20, window_seconds=60))],
)
async def demo_login(payload: DemoLoginRequest, session: AsyncSession = Depends(get_session)) -> DemoLoginResponse:
    path, ttl = await demo_service.demo_login(session, payload.role)
    return DemoLoginResponse(login_url=path, expires_in_minutes=ttl)
