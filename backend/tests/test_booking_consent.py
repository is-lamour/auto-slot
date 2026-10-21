"""Согласие клиента на обработку персональных данных: без галочки запись не принимается,
с галочкой — сохраняются время согласия и редакция текста (/consent)."""
import datetime as dt
from pathlib import Path

import pytest
from sqlalchemy import func, select

from app.models import Booking
from app.services.booking_service import CLIENT_CONSENT_VERSION
from tests.factories import booking_payload, make_world, next_weekday
from tests.test_admin_auth import auth_headers
from tests.test_admin_bookings import quick_payload

TUESDAY = next_weekday(1)
BOOK = "/api/v1/public/test-sto/book"
FRONTEND_LEGAL = Path(__file__).resolve().parents[2] / "frontend" / "src" / "legal" / "documents.ts"


async def bookings_count(session) -> int:
    return await session.scalar(select(func.count()).select_from(Booking))


async def test_booking_without_consent_is_rejected(client, session):
    w = await make_world(session)
    payload = booking_payload(w, TUESDAY, "10:00")
    del payload["consent"]
    r = await client.post(BOOK, json=payload)
    assert r.status_code == 422
    assert r.json()["code"] == "consent_required"
    assert await bookings_count(session) == 0


async def test_booking_with_consent_false_is_rejected(client, session):
    w = await make_world(session)
    r = await client.post(BOOK, json=booking_payload(w, TUESDAY, "10:00", consent=False))
    assert r.status_code == 422 and r.json()["code"] == "consent_required"
    assert await bookings_count(session) == 0


async def test_booking_with_consent_stores_time_and_version(client, session):
    w = await make_world(session)
    before = dt.datetime.now(dt.UTC)
    r = await client.post(BOOK, json=booking_payload(w, TUESDAY, "10:00"))
    assert r.status_code == 201, r.text
    assert "consent" not in r.json()  # во внешний ответ не уходит

    saved = (await session.scalars(select(Booking))).one()
    assert saved.consent_version == CLIENT_CONSENT_VERSION
    assert saved.consent_at is not None
    assert before - dt.timedelta(seconds=5) <= saved.consent_at <= dt.datetime.now(dt.UTC) + dt.timedelta(seconds=5)


async def test_quick_booking_by_staff_has_no_consent_mark(client, session):
    """Мастер записывает клиента сам (по телефону) — согласие берёт устно, отметки в записи нет."""
    w = await make_world(session, chat_id=555_101)
    h = await auth_headers(client, session, w)
    r = await client.post("/api/v1/admin/bookings/quick", json=quick_payload(w), headers=h)
    assert r.status_code == 201, r.text
    saved = (await session.scalars(select(Booking))).one()
    assert saved.consent_at is None and saved.consent_version is None


def test_consent_version_matches_the_published_text():
    """Редакция на сервере = редакция текста согласия на сайте: иначе в записи окажется не та дата."""
    if not FRONTEND_LEGAL.exists():
        pytest.skip("нет исходников фронтенда рядом с backend")
    source = FRONTEND_LEGAL.read_text(encoding="utf-8")
    assert f'CONSENT_VERSION = "{CLIENT_CONSENT_VERSION}"' in source
