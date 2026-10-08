from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.errors import Unauthorized
from app.core.security import decode_access_token
from app.models import Organization

# auto_error=False: отсутствие заголовка превращаем в наш 401 с единым форматом ошибки
_bearer = HTTPBearer(auto_error=False, description="JWT из POST /admin/auth/verify-magic-link")


async def get_current_admin(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    session: AsyncSession = Depends(get_session),
) -> Organization:
    """СТО, от имени которого работает админ. Весь /admin/* скоупится только по ней."""
    if credentials is None:
        raise Unauthorized("Требуется вход")
    org_id = decode_access_token(credentials.credentials)
    org = await session.get(Organization, org_id)
    # Чат отвязан = доступ отозван: JWT остаётся «живым» до exp, но не пускает
    # Отключённое суперадмином СТО тоже не пускаем, даже с ещё живым JWT
    if org is None or org.telegram_chat_id is None or not org.is_active:
        raise Unauthorized("Сессия недействительна или истекла")
    return org
