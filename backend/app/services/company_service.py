"""Сети СТО (companies) и операции суперадмина над владельцами."""

import logging
import uuid
from datetime import datetime, timezone

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import CompanyHasBranches, Conflict, InvalidRequest, NotFound, SlugAlreadyExists
from app.models import Company, Invite, Organization, User, UserRole
from app.schemas.superadmin import CompanyPatch, OwnerStatus
from app.services import auth_service, organization_service

log = logging.getLogger(__name__)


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


async def delete_company(session: AsyncSession, company: Company) -> None:
    """Удаляет сеть без филиалов вместе с её владельцами (организации нет — аккаунты и приглашения не нужны).
    Пока к сети привязано хоть одно СТО — 409: отвязать или удалить филиалы нужно явно."""
    branches = await session.scalar(
        select(func.count()).select_from(Organization).where(Organization.company_id == company.id)
    )
    if branches:
        raise CompanyHasBranches("Сначала отвяжите или удалите филиалы этой сети")
    owner_ids = select(User.id).where(User.company_id == company.id, User.organization_id.is_(None))
    await session.execute(delete(Invite).where(Invite.company_id == company.id))
    await session.execute(delete(Invite).where(Invite.user_id.in_(owner_ids)))
    await session.execute(delete(User).where(User.company_id == company.id, User.organization_id.is_(None)))
    # Сотрудник СТО, у которого осталась «чужая» ссылка на сеть (СТО уже вне сети), просто теряет её
    await session.execute(update(User).where(User.company_id == company.id).values(company_id=None))
    await session.execute(delete(Company).where(Company.id == company.id))
    await session.flush()
    session.expunge_all()
    log.warning("Superadmin deleted company: id=%s name=%s", company.id, company.name)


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
    # derive: ссылку можно показать повторно (токен считается из JWT_SECRET, в БД только его хэш)
    return await auth_service.issue_invite(
        session,
        role=UserRole.OWNER,
        company_id=company_id,
        organization_id=organization_id,
        phone=phone,
        full_name=full_name,
        derive=True,
    )


async def revoke_invite(session: AsyncSession, invite_id: uuid.UUID) -> None:
    deleted = await session.execute(
        delete(Invite).where(Invite.id == invite_id, Invite.used_at.is_(None)).returning(Invite.id)
    )
    if deleted.first() is None:
        raise NotFound("Приглашение не найдено")


async def set_user_active(session: AsyncSession, user_id: uuid.UUID, is_active: bool) -> User:
    user = await get_user(session, user_id)
    user.is_active = is_active
    if not is_active:
        # Отключение отзывает сессии: после включения старые JWT не оживают
        await auth_service.revoke_sessions(session, user)
    await session.flush()
    return user


# ───────────────────── пользователи и доступы (раздел суперадминки) ─────────────────────

USERS_LIMIT = 500


async def get_user(session: AsyncSession, user_id: uuid.UUID) -> User:
    user = await session.get(User, user_id)
    if user is None:
        raise NotFound("Пользователь не найден")
    return user


def _search(model: type[User] | type[Invite], q: str):
    """Поиск по имени (подстрока без учёта регистра) или по цифрам телефона."""
    like = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    conditions = [model.full_name.ilike(like, escape="\\")]
    digits = "".join(ch for ch in q if ch.isdigit())
    if len(digits) > 1:
        conditions.append(model.phone.contains(digits, autoescape=True))
    return or_(*conditions)


async def list_accounts(
    session: AsyncSession,
    *,
    role: UserRole | None = None,
    organization_id: uuid.UUID | None = None,
    company_id: uuid.UUID | None = None,
    is_active: bool | None = None,
    q: str | None = None,
) -> tuple[list[User], list[Invite]]:
    """Все аккаунты платформы и неиспользованные приглашения (в том числе просроченные), новые сверху.
    Фильтр по активности относится только к аккаунтам: с ним приглашения не возвращаются."""

    def narrowed(model: type[User] | type[Invite]):
        query = select(model)
        if role is not None:
            query = query.where(model.role == role)
        if organization_id is not None:
            query = query.where(model.organization_id == organization_id)
        if company_id is not None:
            query = query.where(model.company_id == company_id)
        if q:
            query = query.where(_search(model, q))
        return query.order_by(model.created_at.desc()).limit(USERS_LIMIT)

    users_query = narrowed(User)
    if is_active is not None:
        users_query = users_query.where(User.is_active.is_(is_active))
    users = list(await session.scalars(users_query))
    invites: list[Invite] = []
    if is_active is None:
        # Приглашения «вернуть доступ» — это не новые люди: в списке ожидающих их нет
        invites = list(
            await session.scalars(narrowed(Invite).where(Invite.used_at.is_(None), Invite.user_id.is_(None)))
        )
    return users, invites


async def delete_user(session: AsyncSession, user_id: uuid.UUID) -> None:
    """Удалить аккаунт навсегда (в том числе владельца). Записи клиентов остаются."""
    user = await get_user(session, user_id)
    log.warning(
        "Superadmin deleted user: id=%s role=%s org=%s company=%s",
        user.id, user.role.value, user.organization_id, user.company_id,
    )
    await auth_service.delete_user(session, user)


async def revoke_user_sessions(session: AsyncSession, user_id: uuid.UUID) -> User:
    user = await get_user(session, user_id)
    await auth_service.revoke_sessions(session, user)
    log.warning("Superadmin revoked sessions: user=%s", user.id)
    return user


async def unlink_user_telegram(session: AsyncSession, user_id: uuid.UUID) -> User:
    """Сбросить привязку Telegram (привязали не тот аккаунт): сотрудник привяжет заново из профиля."""
    user = await get_user(session, user_id)
    await auth_service.unlink_telegram(session, user)
    return user


async def set_user_password(session: AsyncSession, user_id: uuid.UUID, password: str) -> User:
    """Ручная установка пароля. Отключённому пользователю пароль тоже можно задать: войти он всё равно не сможет,
    пока его не включат. Сам пароль в лог не попадает."""
    user = await get_user(session, user_id)
    await auth_service.set_password(session, user, password)
    log.warning("Superadmin set password: user=%s role=%s", user.id, user.role.value)
    return user


async def login_as_user(session: AsyncSession, user_id: uuid.UUID) -> tuple[str, int, User]:
    """Одноразовая ссылка входа в кабинет любого сотрудника (режим поддержки). Токен выдаётся реальному
    пользователю: роль, права и отзыв (отключение, «Разлогинить») работают как у него самого."""
    user = await get_user(session, user_id)
    if not user.is_active:
        raise Conflict("Пользователь отключён: сначала включите его")
    if not await auth_service.user_can_login(session, user):
        raise Conflict(
            "СТО пользователя отключено: вход закрыт" if user.organization_id else "В сети нет активных филиалов: вход закрыт"
        )
    token, ttl = await auth_service.issue_user_token(session, user, purpose=auth_service.PURPOSE_IMPERSONATE)
    log.warning("Superadmin login-as-user: user=%s role=%s", user.id, user.role.value)
    return token, ttl, user


async def reset_password_link(session: AsyncSession, user_id: uuid.UUID) -> tuple[str, datetime]:
    user = await get_user(session, user_id)
    if not user.is_active:
        raise Conflict("Пользователь отключён: сначала включите его")
    return await auth_service.issue_password_reset(session, user)


# ───────────────────── владелец сети: статус, вход, перевыпуск ─────────────────────


async def owner_statuses(session: AsyncSession, company_ids: list[uuid.UUID]) -> dict[uuid.UUID, OwnerStatus]:
    """Кто владелец каждой сети: активный владелец всей сети, иначе живое приглашение, иначе отключённый/никого."""
    if not company_ids:
        return {}
    now = datetime.now(timezone.utc)
    owners = await session.scalars(
        select(User)
        .where(User.company_id.in_(company_ids), User.role == UserRole.OWNER, User.organization_id.is_(None))
        .order_by(User.is_active.desc(), User.created_at)
    )
    invites = await session.scalars(
        select(Invite)
        .where(
            Invite.company_id.in_(company_ids),
            Invite.role == UserRole.OWNER,
            Invite.organization_id.is_(None),
            Invite.user_id.is_(None),
            Invite.used_at.is_(None),
            Invite.expires_at > now,
        )
        .order_by(Invite.created_at.desc())
    )
    result: dict[uuid.UUID, OwnerStatus] = {}
    for user in owners:
        if user.company_id is not None and user.company_id not in result:
            state = "active" if user.is_active else "disabled"
            result[user.company_id] = OwnerStatus(
                state=state, user_id=user.id, name=user.full_name, phone=user.phone  # type: ignore[arg-type]
            )
    for invite in invites:
        # Живое приглашение показываем, пока владельца ещё нет вовсе (у зарегистрированного владельца статус свой)
        if invite.company_id is not None and invite.company_id not in result:
            result[invite.company_id] = OwnerStatus(state="pending", invite_id=invite.id)
    return {cid: result.get(cid, OwnerStatus(state="none")) for cid in company_ids}


async def login_as_owner(
    session: AsyncSession, company_id: uuid.UUID, user_id: uuid.UUID | None = None
) -> tuple[str, int, User]:
    """Одноразовая ссылка входа в кабинет владельца сети (режим поддержки). Токен выдаётся реальному владельцу:
    права и отзыв (увольнение, отключение) работают как у него самого."""
    company = await get_company(session, company_id)
    query = select(User).where(User.company_id == company.id, User.role == UserRole.OWNER, User.is_active.is_(True))
    if user_id is not None:
        query = query.where(User.id == user_id)
    else:
        query = query.where(User.organization_id.is_(None))
    user = await session.scalar(query.order_by(User.created_at).limit(1))
    if user is None:
        raise Conflict("У сети нет активного владельца: сначала отправьте ему приглашение")
    if not await auth_service.user_can_login(session, user):
        raise Conflict("В сети нет активных филиалов: вход закрыт")
    token, ttl = await auth_service.issue_user_token(session, user, purpose=auth_service.PURPOSE_IMPERSONATE)
    log.warning("Superadmin login-as-owner: company=%s user=%s", company.id, user.id)
    return token, ttl, user


async def get_live_invite(session: AsyncSession, invite_id: uuid.UUID) -> Invite:
    invite = await session.get(Invite, invite_id)
    now = datetime.now(timezone.utc)
    if invite is None or invite.used_at is not None or invite.expires_at <= now:
        raise NotFound("Приглашение не найдено или уже недействительно")
    return invite


async def invite_link(session: AsyncSession, invite_id: uuid.UUID) -> tuple[Invite, str]:
    """Повторно показывает ссылку приглашения суперадмина. Токен пересчитывается из JWT_SECRET; если секрет
    сменился (или приглашение выдавал владелец), совпадения с хэшем в БД не будет — тогда нужно перевыпустить."""
    invite = await get_live_invite(session, invite_id)
    return invite, auth_service.recover_invite_token(invite)


async def reissue_invite(session: AsyncSession, invite_id: uuid.UUID) -> tuple[Invite, str]:
    """Отзывает приглашение и выдаёт такое же новое (те же роль, область, права, телефон).
    Просроченное неиспользованное приглашение тоже можно перевыпустить: срок начинается заново."""
    old = await session.get(Invite, invite_id)
    if old is None or old.used_at is not None:
        raise NotFound("Приглашение не найдено или уже недействительно")
    return await auth_service.reissue_invite(session, old)


async def issue_reset_invite(session: AsyncSession, user_id: uuid.UUID) -> tuple[Invite, str]:
    """Приглашение «вернуть доступ»: существующий сотрудник задаёт новый пароль (потерян пароль/телефон)."""
    user = await session.get(User, user_id)
    if user is None:
        raise NotFound("Пользователь не найден")
    if not user.is_active:
        raise Conflict("Пользователь отключён: сначала включите его")
    # Прежние живые приглашения этого пользователя гасим: «живая» ссылка одна
    await session.execute(delete(Invite).where(Invite.user_id == user.id, Invite.used_at.is_(None)))
    return await auth_service.issue_invite(
        session,
        role=user.role,
        company_id=user.company_id,
        organization_id=user.organization_id,
        phone=user.phone,
        full_name=user.full_name,
        title=user.title,
        permissions=list(user.permissions or []),
        user_id=user.id,
        derive=True,
    )
