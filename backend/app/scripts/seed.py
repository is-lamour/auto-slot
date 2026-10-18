"""Демо-данные: СТО (Алматы) с постами, услугами и графиком работы.

    python -m app.scripts.seed [--slug nomad-auto] [--name "Nomad Auto"] [--profile default|demo] [--chat-id N]

Профили данных (применяются только при создании СТО):
  default — 3 поста, 5 услуг, график Пн–Сб 09:00–20:00 с обедом (так создаётся «Nomad Auto»);
  demo    — для публичного демо с лендинга (/b/test-sto): 3 поста, 4 популярные услуги, Пн–Сб 09:00–20:00 без перерыва.
            Профиль demo ещё и (идемпотентно, даже для уже существующего СТО) создаёт «Демо-владельца» и «Демо-мастера»
            (вход с лендинга по POST /public/demo-login, нужен DEMO_LOGIN_ENABLED=true) и демо-записи на сегодня и завтра.

Идемпотентен: если СТО со slug уже есть, данные не пересоздаются, печатается ссылка привязки Telegram.
Виджет записи открыт только у СТО с привязанным Telegram-чатом (`online_booking`), поэтому `--chat-id`
привязывает чат-заглушку локально: он заполняется ТОЛЬКО если у СТО чата ещё нет (существующая привязка
не перезаписывается), так что флаг безопасно повторять на уже созданной станции.
"""

import argparse
import asyncio
import sys
from dataclasses import dataclass
from datetime import time

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import database
from app.core.config import get_settings
from app.models import Organization, ScheduleRule, Service, WorkBay
from app.services import demo_service, organization_service

# (название, описание, цена в тенге, длительность в минутах)
ServiceRow = tuple[str, str | None, int, int]

SERVICES: list[ServiceRow] = [
    ("Замена масла и фильтров", "Масло, масляный и воздушный фильтр", 12000, 30),
    ("Переобувка R16–R17", "Снять/установить, балансировка 4 колёс", 14000, 60),
    ("Диагностика ходовой", "Осмотр на подъёмнике", 6000, 45),
    ("Развал-схождение", None, 15000, 60),
    ("Быстрый осмотр перед поездкой", None, 3000, 20),
]

DEMO_SERVICES: list[ServiceRow] = [
    ("Замена масла и фильтра", "Масло, масляный фильтр, работа", 12000, 30),
    ("Диагностика ходовой части", "Осмотр на подъёмнике, заключение мастера", 6000, 40),
    ("Замена тормозных колодок", "Передняя или задняя ось, без стоимости запчастей", 15000, 60),
    ("Переобувка R16–R17", "Снять/установить, балансировка 4 колёс", 14000, 60),
]


@dataclass(frozen=True)
class Profile:
    bays: tuple[str, ...]
    services: list[ServiceRow]
    windows: tuple[tuple[time, time], ...]  # рабочие окна дня; два окна = обеденный перерыв


PROFILES: dict[str, Profile] = {
    "default": Profile(
        bays=("Подъемник 1", "Подъемник 2", "Яма"),
        services=SERVICES,
        windows=((time(9), time(13)), (time(14), time(20))),
    ),
    "demo": Profile(
        bays=("Подъёмник 1", "Подъёмник 2", "Пост диагностики"),
        services=DEMO_SERVICES,
        windows=((time(9), time(20)),),
    ),
}


@dataclass
class SeedResult:
    org: Organization
    created: bool
    chat_bound: bool = False  # чат привязан именно этим запуском
    chat_conflict: bool = False  # --chat-id уже занят другой станцией (уникальный индекс)
    demo_users: bool = False  # профиль demo: демо-сотрудники на месте (созданы сейчас или уже были)
    demo_bookings: int = 0  # сколько демо-записей создано этим запуском


async def ensure_station(
    session: AsyncSession,
    slug: str,
    name: str,
    *,
    profile: str = "default",
    chat_id: int | None = None,
) -> SeedResult:
    """Создаёт СТО по профилю, если его нет; пустую привязку чата заполняет, существующую не трогает."""
    p = PROFILES[profile]
    org = await session.scalar(select(Organization).where(Organization.slug == slug))
    created = org is None
    if org is None:
        org = Organization(
            name=name, slug=slug, phone="+77011234567", address="Алматы, ул. Розыбакиева, 1", city="Алматы"
        )
        session.add(org)
        await session.flush()

        session.add_all(
            [WorkBay(organization_id=org.id, name=n, sort_order=i) for i, n in enumerate(p.bays)]
        )
        session.add_all(
            [
                Service(organization_id=org.id, name=n, description=d, price=pr, duration_minutes=m)
                for n, d, pr, m in p.services
            ]
        )
        for dow in range(6):  # Пн–Сб
            for start, end in p.windows:
                session.add(ScheduleRule(organization_id=org.id, day_of_week=dow, start_time=start, end_time=end))
        session.add(
            ScheduleRule(organization_id=org.id, day_of_week=6, start_time=time(0), end_time=time(0), is_day_off=True)
        )

    result = SeedResult(org=org, created=created)
    if chat_id is not None and org.telegram_chat_id is None:
        holder = await session.scalar(
            select(Organization.id).where(Organization.telegram_chat_id == chat_id, Organization.id != org.id)
        )
        if holder is not None:
            result.chat_conflict = True
        else:
            org.telegram_chat_id = chat_id
            result.chat_bound = True
    if profile == "demo":
        await demo_service.ensure_demo_users(session, org)
        result.demo_users = True
        result.demo_bookings = await demo_service.ensure_demo_bookings(session, org)
    await session.commit()
    return result


async def seed(slug: str, name: str, profile: str = "default", chat_id: int | None = None) -> None:
    async with database.SessionLocal() as session:
        result = await ensure_station(session, slug, name, profile=profile, chat_id=chat_id)
        org = result.org
        online = org.telegram_chat_id is not None
        token = None
        if not online:
            token = organization_service.issue_bind_token(org)  # открытый токен виден только в этом выводе
            await session.commit()

    settings = get_settings()
    print(f"{'Создано' if result.created else 'Уже существует'}: {name} → /api/v1/public/{slug}")
    if result.created:
        print(f"Профиль данных: {profile}")
    if result.chat_bound:
        print(f"Telegram: привязан чат-заглушка {chat_id} (локальная разработка)")
    elif result.chat_conflict:
        print(f"ВНИМАНИЕ: чат {chat_id} уже привязан к другой станции, у {slug} привязка не заполнена")
    print(f"Онлайн-запись: {'открыта' if online else 'ЗАКРЫТА — не привязан Telegram'}")
    if result.demo_users:
        print(f"Демо-кабинеты: Демо-владелец и Демо-мастер готовы, демо-записей добавлено: {result.demo_bookings}")
        if not settings.demo_login_enabled:
            print("ВНИМАНИЕ: DEMO_LOGIN_ENABLED=false, кнопки лендинга «Войти в демо-кабинет» не работают")
    if not online:
        if settings.telegram_bot_username:
            print(f"Привязка Telegram: https://t.me/{settings.telegram_bot_username}?start={token}")
        else:
            print(f"Привязка Telegram: отправьте боту  /start {token}")
    await database.engine.dispose()


if __name__ == "__main__":
    # stdout не всегда UTF-8 (Windows: cp1251 при выводе в pipe, так сид запускает Playwright):
    # символ вне кодировки не должен ронять сид уже после того, как данные записаны
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="replace")
    parser = argparse.ArgumentParser()
    parser.add_argument("--slug", default="nomad-auto")
    parser.add_argument("--name", default="Nomad Auto")
    parser.add_argument("--profile", choices=sorted(PROFILES), default="default")
    parser.add_argument("--chat-id", type=int, default=None, help="привязать этот Telegram-чат, если у СТО его ещё нет")
    args = parser.parse_args()
    asyncio.run(seed(args.slug, args.name, args.profile, args.chat_id))
