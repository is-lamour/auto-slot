"""Демо-данные: СТО «Nomad Auto» (Алматы), 3 поста, 5 услуг, график Пн–Сб 09:00–20:00 с обедом.

    python -m app.scripts.seed [--slug nomad-auto] [--name "Nomad Auto"]

Идемпотентен: если СТО со slug уже есть, ничего не создаёт и печатает ссылку привязки Telegram.
"""

import argparse
import asyncio
import sys
from datetime import time

from sqlalchemy import select

from app.core import database
from app.core.config import get_settings
from app.models import Organization, ScheduleRule, Service, WorkBay

SERVICES = [
    ("Замена масла и фильтров", "Масло, масляный и воздушный фильтр", 12000, 30),
    ("Переобувка R16–R17", "Снять/установить, балансировка 4 колёс", 14000, 60),
    ("Диагностика ходовой", "Осмотр на подъёмнике", 6000, 45),
    ("Развал-схождение", None, 15000, 60),
    ("Быстрый осмотр перед поездкой", None, 3000, 20),
]


async def seed(slug: str, name: str) -> None:
    async with database.SessionLocal() as session:
        org = await session.scalar(select(Organization).where(Organization.slug == slug))
        created = org is None
        if org is None:
            org = Organization(
                name=name, slug=slug, phone="+77011234567", address="Алматы, ул. Розыбакиева, 1", city="Алматы"
            )
            session.add(org)
            await session.flush()

            session.add_all(
                [WorkBay(organization_id=org.id, name=n, sort_order=i) for i, n in enumerate(
                    ["Подъемник 1", "Подъемник 2", "Яма"]
                )]
            )
            session.add_all(
                [
                    Service(organization_id=org.id, name=n, description=d, price=p, duration_minutes=m)
                    for n, d, p, m in SERVICES
                ]
            )
            for dow in range(6):  # Пн–Сб: 09:00–13:00 и 14:00–20:00 (обед)
                session.add(ScheduleRule(organization_id=org.id, day_of_week=dow, start_time=time(9), end_time=time(13)))
                session.add(ScheduleRule(organization_id=org.id, day_of_week=dow, start_time=time(14), end_time=time(20)))
            session.add(
                ScheduleRule(organization_id=org.id, day_of_week=6, start_time=time(0), end_time=time(0), is_day_off=True)
            )
            await session.commit()
        token = org.telegram_bind_token

    settings = get_settings()
    print(f"{'Создано' if created else 'Уже существует'}: {name} → /api/v1/public/{slug}")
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
    args = parser.parse_args()
    asyncio.run(seed(args.slug, args.name))
