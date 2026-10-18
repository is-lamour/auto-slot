"""Автоочистка записей демо-СТО: всё старше 2 часов (по created_at) удаляется, чужие СТО не затрагиваются."""

import datetime as dt

import pytest
from sqlalchemy import select

from app import main as app_main
from app.core.config import get_settings
from app.models import Booking
from app.services import demo_service
from tests.factories import make_booking, make_world
from tests.test_demo_login import URL, demo_bookings, seed_demo


@pytest.fixture(autouse=True)
def demo_enabled(monkeypatch):
    monkeypatch.setattr(get_settings(), "demo_login_enabled", True)


async def _age(session, booking, *, hours: float):
    booking.created_at = dt.datetime.now(dt.UTC) - dt.timedelta(hours=hours)
    await session.commit()


def _tomorrow() -> dt.datetime:
    return dt.datetime.now(dt.UTC).replace(hour=9, minute=0, second=0, microsecond=0) + dt.timedelta(days=1)


async def test_demo_login_purges_old_bookings_including_widget_ones(client, session):
    w = await seed_demo(session, bays=3)
    old_widget = await make_booking(session, w, start=_tomorrow() + dt.timedelta(hours=1))
    fresh_widget = await make_booking(session, w, start=_tomorrow() + dt.timedelta(hours=3), bay=1)
    await _age(session, old_widget, hours=2.5)
    old_id, fresh_id = old_widget.id, fresh_widget.id

    await client.post(URL, json={"role": "owner"})

    assert await session.scalar(select(Booking.id).where(Booking.id == old_id)) is None
    assert await session.scalar(select(Booking.id).where(Booking.id == fresh_id)) is not None


async def test_old_template_bookings_are_replaced_with_fresh_ones(client, session):
    await seed_demo(session, bays=3)
    await client.post(URL, json={"role": "owner"})
    before = await demo_bookings(session)
    for b in before:
        b.created_at = dt.datetime.now(dt.UTC) - dt.timedelta(hours=3)
    await session.commit()
    before_ids = {b.id for b in before}

    await client.post(URL, json={"role": "owner"})

    after = await demo_bookings(session)
    assert len(after) == 9 and not ({b.id for b in after} & before_ids)


async def test_purge_never_touches_other_organizations(session):
    demo = await make_world(session, slug="test-sto")
    other = await make_world(session, slug="other-sto")
    mine = await make_booking(session, demo, start=_tomorrow())
    foreign = await make_booking(session, other, start=_tomorrow())
    await _age(session, mine, hours=5)
    await _age(session, foreign, hours=500)
    foreign_id = foreign.id

    deleted = await demo_service.purge_stale_demo_bookings(session, demo.org)
    await session.commit()

    assert deleted == 1
    assert await session.scalar(select(Booking.id).where(Booking.id == foreign_id)) is not None


async def test_purge_boundary_is_two_hours_by_created_at(session):
    w = await make_world(session)
    young = await make_booking(session, w, start=_tomorrow())
    old = await make_booking(session, w, start=_tomorrow() + dt.timedelta(hours=2), bay=1)
    await _age(session, young, hours=1.9)
    await _age(session, old, hours=2.1)
    young_id = young.id

    assert await demo_service.purge_stale_demo_bookings(session, w.org) == 1
    await session.commit()
    assert list(await session.scalars(select(Booking.id))) == [young_id]


async def test_worker_purge_runs_only_with_demo_login_enabled_and_only_for_the_demo_org(session, monkeypatch):
    demo = await make_world(session, slug=get_settings().demo_org_slug)
    other = await make_world(session, slug="other-sto")
    mine = await make_booking(session, demo, start=_tomorrow())
    foreign = await make_booking(session, other, start=_tomorrow())
    await _age(session, mine, hours=3)
    await _age(session, foreign, hours=3)
    mine_id, foreign_id = mine.id, foreign.id

    monkeypatch.setattr(get_settings(), "demo_login_enabled", False)
    await app_main._purge_demo_bookings()
    assert await session.scalar(select(Booking.id).where(Booking.id == mine_id)) is not None

    monkeypatch.setattr(get_settings(), "demo_login_enabled", True)
    await app_main._purge_demo_bookings()
    assert await session.scalar(select(Booking.id).where(Booking.id == mine_id)) is None
    assert await session.scalar(select(Booking.id).where(Booking.id == foreign_id)) is not None
