"""DEV_FIXED_NOW (core/clock.py): остановленные часы для записи демо-видео и ручных проверок.

Момент нарочно в прошлом: если сервер его проигнорирует и возьмёт настоящее время, слоты на эту дату вернут 422.
"""

import datetime as dt
import os
import subprocess
import sys
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from pydantic import ValidationError
from sqlalchemy import select

from app.core.clock import now_utc
from app.core.config import Settings, get_settings
from app.models import Booking
from app.services import admin_service, demo_service
from tests.factories import booking_payload, local_dt, make_booking, make_world

ALMATY = ZoneInfo("Asia/Almaty")
FIXED = dt.datetime(2025, 3, 5, 10, 0, tzinfo=ALMATY)  # среда, 10:00 по Алматы
DAY = FIXED.date()
BACKEND = Path(__file__).resolve().parents[1]


@pytest.fixture
def fixed_clock(monkeypatch):
    monkeypatch.setattr(get_settings(), "dev_fixed_now", FIXED)


async def get_slots(client, day: dt.date, w) -> "object":
    return await client.get("/api/v1/public/test-sto/slots", params={"date": day.isoformat(), "service_id": str(w.s30.id)})


# ───────────────────────────── настройка ─────────────────────────────


def test_prod_refuses_fixed_clock():
    with pytest.raises(ValidationError, match="DEV_FIXED_NOW запрещён в prod"):
        Settings(app_env="prod", jwt_secret="j" * 40, dev_fixed_now="2026-11-03T10:00:00+05:00", _env_file=None)


def test_fixed_clock_needs_a_timezone():
    with pytest.raises(ValidationError, match="с часовым поясом"):
        Settings(app_env="dev", dev_fixed_now="2026-11-03T10:00:00", _env_file=None)


def test_fixed_clock_is_read_from_environment(monkeypatch):
    monkeypatch.setenv("DEV_FIXED_NOW", "2026-11-03T10:00:00+05:00")
    assert Settings(_env_file=None).dev_fixed_now == dt.datetime(2026, 11, 3, 5, 0, tzinfo=dt.UTC)
    monkeypatch.setenv("DEV_FIXED_NOW", "")  # пустая строка из .env — как не задано
    assert Settings(_env_file=None).dev_fixed_now is None


def test_now_utc_returns_the_fixed_moment_in_utc(fixed_clock):
    assert now_utc() == FIXED and now_utc().utcoffset() == dt.timedelta(0)
    assert now_utc() == now_utc()  # часы стоят


def test_now_utc_is_real_time_without_the_setting(monkeypatch):
    monkeypatch.setattr(get_settings(), "dev_fixed_now", None)
    assert abs(now_utc() - dt.datetime.now(dt.UTC)) < dt.timedelta(seconds=5)


# ───────────────────────────── слоты и записи ─────────────────────────────


async def test_slots_are_deterministic_from_the_fixed_moment(client, session, fixed_clock):
    w = await make_world(session)  # Пн–Сб 09:00–18:00, минимум 30 минут до визита
    first = await get_slots(client, DAY, w)
    second = await get_slots(client, DAY, w)
    assert first.status_code == 200, first.text
    slots = first.json()["slots"]
    assert slots == second.json()["slots"]
    assert slots[0] == "10:30" and slots[-1] == "17:30"  # 10:00 + 30 минут; утро уже прошло
    # «Вчера» относительно остановленного момента — прошлое, хотя по настоящему календарю оно тоже давно прошло
    assert (await get_slots(client, DAY - dt.timedelta(days=1), w)).status_code == 422
    assert (await get_slots(client, DAY + dt.timedelta(days=1), w)).json()["slots"][0] == "09:00"


async def test_booking_is_validated_against_the_fixed_moment(client, session, fixed_clock):
    w = await make_world(session)
    base = "/api/v1/public/test-sto/book"
    assert (await client.post(base, json=booking_payload(w, DAY, "10:00"))).status_code == 409  # меньше 30 минут
    r = await client.post(base, json=booking_payload(w, DAY, "11:00"))
    assert r.status_code == 201, r.text


async def test_demo_bookings_are_placed_on_fixed_today_and_tomorrow(session, fixed_clock):
    w = await make_world(session)
    created = await demo_service.ensure_demo_bookings(session, w.org)
    await session.commit()
    assert created > 0
    days = {b.start_time.astimezone(ALMATY).date() for b in await session.scalars(select(Booking))}
    assert days == {DAY, DAY + dt.timedelta(days=1)}


def test_admin_today_follows_the_fixed_clock(fixed_clock):
    org = type("Org", (), {"timezone": "Europe/Moscow"})()
    assert admin_service._today(org, None) == DAY  # 10:00 по Алматы = 08:00 по Москве, тот же день


async def test_demo_purge_keeps_using_real_time(session, monkeypatch):
    # created_at ставит БД по настоящим часам: остановленное «сейчас» в будущем не должно делать свежие записи старыми
    monkeypatch.setattr(get_settings(), "dev_fixed_now", dt.datetime(2030, 1, 1, tzinfo=dt.UTC))
    w = await make_world(session)
    await make_booking(session, w, start=local_dt(dt.date.today() + dt.timedelta(days=3), "10:00"))
    assert await demo_service.purge_stale_demo_bookings(session, w.org) == 0


# ───────────────────────────── профиль сида E2E ─────────────────────────────


def _seed_profile(value: str | None) -> subprocess.CompletedProcess:
    # В подпроцессе: e2e_prepare при импорте выставляет переменные окружения (JWT_SECRET, TELEGRAM_BOT_TOKEN)
    env = {k: v for k, v in os.environ.items() if k != "E2E_SEED_PROFILE"}
    env["PYTHONIOENCODING"] = "utf-8"  # иначе на Windows дочерний Python пишет stderr в cp1251
    if value is not None:
        env["E2E_SEED_PROFILE"] = value
    return subprocess.run(
        [sys.executable, "-c", "from app.scripts.e2e_prepare import seed_profile; print(seed_profile())"],
        cwd=BACKEND, env=env, capture_output=True, text=True, encoding="utf-8",
    )


@pytest.mark.parametrize(("value", "expected"), [(None, "default"), ("", "default"), ("demo", "demo"), (" demo ", "demo")])
def test_e2e_seed_profile(value, expected):
    proc = _seed_profile(value)
    assert proc.returncode == 0, proc.stderr
    assert proc.stdout.strip() == expected


def test_e2e_seed_profile_rejects_unknown_value():
    proc = _seed_profile("prod")
    assert proc.returncode != 0 and "неизвестный профиль" in proc.stderr
