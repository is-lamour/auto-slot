import asyncio
import os
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

TEST_DB_URL = os.environ.get(
    "TEST_DATABASE_URL", "postgresql+asyncpg://autoslot:autoslot@localhost:5432/autoslot_test"
)
# Настройки ДОЛЖНЫ быть выставлены до импорта app.* (engine создаётся на импорте)
os.environ["DATABASE_URL"] = TEST_DB_URL
os.environ["RATE_LIMIT_ENABLED"] = "false"
os.environ["EXPIRY_WORKER_ENABLED"] = "false"
os.environ["BCRYPT_ROUNDS"] = "4"  # хэш пароля в тестах не должен занимать сотни миллисекунд
os.environ.pop("TELEGRAM_BOT_TOKEN", None)

import asyncpg  # noqa: E402
import pytest  # noqa: E402
import pytest_asyncio  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.core import database  # noqa: E402
from app.core.rate_limit import reset_all_limiters  # noqa: E402
from app.main import app  # noqa: E402
from app.services.telegram_service import telegram  # noqa: E402

BACKEND_DIR = Path(__file__).resolve().parent.parent


def _ensure_database() -> None:
    """Создаёт тестовую БД, если её нет."""
    dsn = TEST_DB_URL.replace("postgresql+asyncpg://", "postgresql://")
    admin_dsn, _, db_name = dsn.rpartition("/")

    async def run() -> None:
        conn = await asyncpg.connect(admin_dsn + "/postgres")
        try:
            exists = await conn.fetchval("SELECT 1 FROM pg_database WHERE datname = $1", db_name)
            if not exists:
                await conn.execute(f'CREATE DATABASE "{db_name}"')
        finally:
            await conn.close()

    asyncio.run(run())


@pytest.fixture(scope="session", autouse=True)
def migrated_db():
    """downgrade base → upgrade head: заодно проверяем, что миграции обратимы.

    Alembic запускаем в подпроцессе: его env.py использует asyncio.run().
    """
    _ensure_database()
    env = {**os.environ, "DATABASE_URL": TEST_DB_URL}
    for args in (["downgrade", "base"], ["upgrade", "head"]):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=BACKEND_DIR, env=env, check=True)


@pytest_asyncio.fixture(autouse=True)
async def clean_db(migrated_db):
    yield
    async with database.engine.begin() as conn:
        await conn.execute(
            text(
                "TRUNCATE bookings, admin_login_tokens, schedule_exceptions, schedule_rules, services, work_bays, "
                "invites, users, organizations, companies RESTART IDENTITY CASCADE"
            )
        )
    reset_all_limiters()


@pytest_asyncio.fixture
async def session():
    async with database.SessionLocal() as s:
        yield s


@pytest_asyncio.fixture
async def client():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


class FakeBot:
    """Подмена aiogram.Bot: запоминает вызовы, сети не касается."""

    def __init__(self, fail: bool = False) -> None:
        self.fail = fail
        self.sent: list[dict] = []
        self.edited: list[dict] = []
        self._next_id = 100

    async def send_message(self, chat_id, text, **kwargs):
        if self.fail:
            from aiogram.exceptions import TelegramAPIError

            raise TelegramAPIError(method=None, message="boom")
        self._next_id += 1
        self.sent.append({"chat_id": chat_id, "text": text, **kwargs})
        return SimpleNamespace(message_id=self._next_id)

    async def edit_message_text(self, text, chat_id=None, message_id=None, **kwargs):
        self.edited.append({"text": text, "chat_id": chat_id, "message_id": message_id, **kwargs})


@pytest.fixture
def fake_bot():
    bot = FakeBot()
    telegram.bot = bot
    yield bot
    telegram.bot = None
