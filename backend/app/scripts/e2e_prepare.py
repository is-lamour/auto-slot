"""Готовит окружение для E2E (Playwright): чистая БД, миграции, сид «Nomad Auto», сессия мастера.

    python -m app.scripts.e2e_prepare <storage_state.json> <frontend_origin>

Пересоздаёт БД из DATABASE_URL (по умолчанию autoslot_e2e на тестовом Postgres :15432) — dev-данные не трогает.
Пишет storageState для Playwright: JWT мастера уже лежит в localStorage фронтенда.
Подпись JWT берётся из JWT_SECRET — он должен совпадать с тем, с которым запущен uvicorn.

E2E_SEED_PROFILE — профиль сида (app/scripts/seed.py --profile): default (по умолчанию, обычные E2E) или demo
(демо-сотрудники и записи на сегодня и завтра — для записи видео, frontend/playwright.video.config.ts). Записи демо
считаются от «сейчас» сервера: при DEV_FIXED_NOW — от остановленного момента.
"""

import asyncio
import json
import os
import subprocess
import sys
from pathlib import Path

DEFAULT_URL = "postgresql+asyncpg://autoslot:autoslot@127.0.0.1:15432/autoslot_e2e"
os.environ.setdefault("DATABASE_URL", DEFAULT_URL)
os.environ.setdefault("JWT_SECRET", "e2e-only-secret-not-for-production-0123456789")
os.environ["TELEGRAM_BOT_TOKEN"] = ""  # без бота: уведомления отключены

import asyncpg  # noqa: E402
from sqlalchemy import select  # noqa: E402

from app.core import database  # noqa: E402
from app.core.security import create_access_token  # noqa: E402
from app.models import Organization  # noqa: E402

BACKEND_DIR = Path(__file__).resolve().parents[2]
SLUG = "nomad-auto"
TOKEN_KEY = "autoslot:admin:token"  # frontend/src/lib/adminSession.ts
E2E_CHAT_ID = 900_000_001
SEED_PROFILES = ("default", "demo")


def seed_profile() -> str:
    profile = os.environ.get("E2E_SEED_PROFILE", "").strip() or "default"
    if profile not in SEED_PROFILES:
        raise SystemExit(f"E2E_SEED_PROFILE: неизвестный профиль '{profile}', допустимы: {', '.join(SEED_PROFILES)}")
    return profile


async def recreate_database(url: str) -> None:
    dsn = url.replace("postgresql+asyncpg://", "postgresql://")
    admin_dsn, _, db_name = dsn.rpartition("/")
    if not db_name.endswith("_e2e"):  # защита от случайного DROP dev/prod базы
        raise SystemExit(f"Отказ: E2E пересоздаёт только БД с суффиксом _e2e, а не '{db_name}'")
    conn = await asyncpg.connect(admin_dsn + "/postgres")
    try:
        await conn.execute(f'DROP DATABASE IF EXISTS "{db_name}" WITH (FORCE)')
        await conn.execute(f'CREATE DATABASE "{db_name}"')
    finally:
        await conn.close()


def run_module(*args: str) -> None:
    subprocess.run([sys.executable, "-m", *args], cwd=BACKEND_DIR, check=True)


async def make_admin_token() -> str:
    async with database.SessionLocal() as session:
        org = await session.scalar(select(Organization).where(Organization.slug == SLUG))
        assert org is not None, "сид не создал организацию"
        org.telegram_chat_id = E2E_CHAT_ID  # без привязанного чата JWT не пускает в /admin/*
        await session.commit()
        token, _ = create_access_token(org.id)
    await database.engine.dispose()
    return token


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    state_path, origin = Path(sys.argv[1]), sys.argv[2]
    profile = seed_profile()  # до пересоздания БД: опечатка в профиле не должна стоить базы

    asyncio.run(recreate_database(os.environ["DATABASE_URL"]))
    run_module("alembic", "upgrade", "head")
    run_module("app.scripts.seed", "--slug", SLUG, "--profile", profile)
    token = asyncio.run(make_admin_token())

    state = {"cookies": [], "origins": [{"origin": origin, "localStorage": [{"name": TOKEN_KEY, "value": token}]}]}
    state_path.parent.mkdir(parents=True, exist_ok=True)
    state_path.write_text(json.dumps(state), encoding="utf-8")
    print(f"E2E готово: БД пересоздана, сид {SLUG} (профиль {profile}), сессия мастера → {state_path}")


if __name__ == "__main__":
    # Playwright читает вывод через pipe: на Windows это cp1251, символ вне кодировки не должен ронять подготовку
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="replace")
    main()
