import datetime as dt
import itertools
from dataclasses import dataclass
from types import EllipsisType
from zoneinfo import ZoneInfo

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import default_permissions
from app.core.security import hash_password
from app.models import (
    Booking,
    BookingStatus,
    Company,
    Organization,
    ScheduleRule,
    Service,
    User,
    UserRole,
    WorkBay,
)
from app.services.auth_service import token_for_user
from app.services.booking_service import service_snapshot
from app.services.organization_service import issue_bind_token

ALMATY = ZoneInfo("Asia/Almaty")
_chat_seq = itertools.count(700_000_001)


@dataclass
class World:
    org: Organization
    bays: list[WorkBay]
    s30: Service  # 30 минут
    s60: Service  # 60 минут
    bind_token: str = ""  # открытый токен привязки (в БД лежит только хэш)


async def make_world(
    session: AsyncSession,
    *,
    slug: str = "test-sto",
    bays: int = 2,
    auto_confirm: bool = False,
    chat_id: int | None | EllipsisType = ...,
    open_at: dt.time = dt.time(9),
    close_at: dt.time = dt.time(18),
    **org_kwargs,
) -> World:
    """СТО с графиком Пн–Сб open–close (Вс выходной), N постами и услугами на 30 и 60 минут.

    chat_id не указан — Telegram «привязан» к уникальному чату: без привязки виджет записи закрыт.
    chat_id=None — СТО без привязки.
    """
    if chat_id is ...:
        chat_id = next(_chat_seq)
    org = Organization(
        name="Nomad Auto",
        slug=slug,
        phone="+77010000000",
        address="Алматы, ул. Тестовая, 1",
        city="Алматы",
        auto_confirm=auto_confirm,
        telegram_chat_id=chat_id,
        **org_kwargs,
    )
    session.add(org)
    await session.flush()

    bay_objs = [
        WorkBay(organization_id=org.id, name=f"Подъемник {i + 1}", sort_order=i) for i in range(bays)
    ]
    s30 = Service(organization_id=org.id, name="Замена масла", price=12000, duration_minutes=30)
    s60 = Service(organization_id=org.id, name="Переобувка", price=14000, duration_minutes=60)
    session.add_all([*bay_objs, s30, s60])
    for dow in range(6):
        session.add(ScheduleRule(organization_id=org.id, day_of_week=dow, start_time=open_at, end_time=close_at))
    session.add(
        ScheduleRule(
            organization_id=org.id, day_of_week=6, start_time=dt.time(0), end_time=dt.time(0), is_day_off=True
        )
    )
    bind_token = issue_bind_token(org)
    await session.commit()
    return World(org=org, bays=bay_objs, s30=s30, s60=s60, bind_token=bind_token)


def next_weekday(weekday: int, min_days_ahead: int = 2) -> dt.date:
    """Ближайшая будущая дата с нужным днём недели (0=Пн … 6=Вс)."""
    d = dt.date.today() + dt.timedelta(days=min_days_ahead)
    while d.weekday() != weekday:
        d += dt.timedelta(days=1)
    return d


def local_dt(day: dt.date, hhmm: str) -> dt.datetime:
    h, m = map(int, hhmm.split(":"))
    return dt.datetime.combine(day, dt.time(h, m), tzinfo=ALMATY)


async def make_booking(
    session: AsyncSession,
    world: World,
    *,
    bay: int = 0,
    service: Service | None = None,
    start: dt.datetime,
    minutes: int | None = None,
    status: BookingStatus = BookingStatus.PENDING,
    commit: bool = True,
    **kwargs,
) -> Booking:
    service = service or world.s30
    minutes = minutes or service.duration_minutes
    b = Booking(
        organization=world.org,
        work_bay=world.bays[bay],
        service=service,
        client_name=kwargs.pop("client_name", "Болат"),
        client_phone=kwargs.pop("client_phone", "+77011234567"),
        car_brand_model=kwargs.pop("car_brand_model", "Toyota Camry 70, 2021"),
        start_time=start,
        end_time=start + dt.timedelta(minutes=minutes),
        status=status,
        **{**service_snapshot(world.org, service), **kwargs},
    )
    session.add(b)
    if commit:
        await session.commit()
    else:
        await session.flush()
    return b


_phone_seq = itertools.count(1)


def booking_payload(world: World, day: dt.date, hhmm: str, *, service: Service | None = None, **over) -> dict:
    return {
        "service_id": str((service or world.s30).id),
        "date": day.isoformat(),
        "time": hhmm,
        "client_name": "Болат",
        # у каждой заявки свой номер: иначе сработает защита от дублей по телефону
        "client_phone": f"+7 701 {next(_phone_seq):07d}",
        "car_brand_model": "Toyota Camry 70, 2021",
        "consent": True,
        **over,
    }


# ───────────────────────────── сети, сотрудники ─────────────────────────────

PASSWORD = "correct-horse-1"
_user_phone_seq = itertools.count(1)


async def make_company(session: AsyncSession, *, name: str = "Denso Service", slug: str | None = "denso") -> Company:
    company = Company(name=name, slug=slug)
    session.add(company)
    await session.commit()
    return company


async def make_user(
    session: AsyncSession,
    *,
    role: UserRole = UserRole.OWNER,
    org: Organization | None = None,
    company: Company | None = None,
    phone: str | None = None,
    password: str = PASSWORD,
    full_name: str = "Айбек Тестов",
    is_active: bool = True,
    permissions: list[str] | None = None,
    title: str | None = None,
    telegram_user_id: int | None = None,
) -> User:
    """Сотрудник. org задан — доступ к одному СТО; только company (роль OWNER) — ко всей сети.
    permissions не заданы — права по умолчанию для роли (как у приглашённого без явного списка)."""
    user = User(
        phone=phone or f"+7702{next(_user_phone_seq):07d}",
        password_hash=hash_password(password),
        full_name=full_name,
        company_id=company.id if company else (org.company_id if org else None),
        organization_id=org.id if org else None,
        role=role,
        is_active=is_active,
        title=title,
        permissions=default_permissions(role.value) if permissions is None else permissions,
        telegram_user_id=telegram_user_id,
    )
    session.add(user)
    await session.commit()
    return user


def user_headers(user: User, branch: Organization | None = None) -> dict[str, str]:
    token, _ = token_for_user(user)
    headers = {"Authorization": f"Bearer {token}"}
    if branch is not None:
        headers["X-Organization-Id"] = str(branch.id)
    return headers
