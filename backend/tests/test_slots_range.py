"""GET /public/{slug}/slots/range: слоты на неделю одним запросом (лента дат виджета)."""

import datetime as dt

from app.core.config import get_settings
from tests.factories import local_dt, make_booking, make_world, next_weekday

MONDAY = next_weekday(0)
URL = "/api/v1/public/test-sto/slots/range"


def params(first: dt.date, service, **over) -> dict:
    return {"from": first.isoformat(), "service_id": str(service.id), **over}


async def test_range_returns_a_week_matching_single_day_endpoint(client, session):
    w = await make_world(session)
    r = await client.get(URL, params=params(MONDAY, w.s30))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["timezone"] == "Asia/Almaty" and body["service_id"] == str(w.s30.id)
    assert [d["date"] for d in body["days"]] == [(MONDAY + dt.timedelta(days=i)).isoformat() for i in range(7)]

    single = await client.get(
        "/api/v1/public/test-sto/slots", params={"date": MONDAY.isoformat(), "service_id": str(w.s30.id)}
    )
    assert body["days"][0]["slots"] == single.json()["slots"] and len(body["days"][0]["slots"]) == 18
    assert body["days"][6]["slots"] == []  # воскресенье — выходной


async def test_range_excludes_busy_slots(client, session):
    w = await make_world(session, bays=1)
    await make_booking(session, w, start=local_dt(MONDAY, "10:00"))
    days = (await client.get(URL, params=params(MONDAY, w.s30, days=2))).json()["days"]
    assert len(days) == 2
    assert "10:00" not in days[0]["slots"] and "10:00" in days[1]["slots"]


async def test_range_gives_empty_days_outside_the_booking_window(client, session):
    # лента дат запрашивается целиком: прошедший день и хвост за горизонтом — пустые, а не 422
    w = await make_world(session)
    past = dt.date.today() - dt.timedelta(days=3)
    r = await client.get(URL, params=params(past, w.s30, days=2))
    assert r.status_code == 200 and [d["slots"] for d in r.json()["days"]] == [[], []]

    far = dt.date.today() + dt.timedelta(days=get_settings().booking_horizon_days + 5)
    r = await client.get(URL, params=params(far, w.s30))
    assert r.status_code == 200 and all(d["slots"] == [] for d in r.json()["days"])


async def test_range_validates_days_and_service(client, session):
    w = await make_world(session)
    other = await make_world(session, slug="other-sto")
    assert (await client.get(URL, params=params(MONDAY, w.s30, days=8))).status_code == 422
    assert (await client.get(URL, params=params(MONDAY, w.s30, days=0))).status_code == 422
    assert (await client.get(URL, params=params(MONDAY, other.s30))).status_code == 404  # чужая услуга
    assert (await client.get("/api/v1/public/nope/slots/range", params=params(MONDAY, w.s30))).status_code == 404


async def test_range_shares_the_rate_limit_with_single_day_slots(client, session, monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_enabled", True)
    w = await make_world(session)
    codes = [(await client.get(URL, params=params(MONDAY, w.s30, days=1))).status_code for _ in range(60)]
    assert set(codes) == {200}
    single = await client.get(
        "/api/v1/public/test-sto/slots", params={"date": MONDAY.isoformat(), "service_id": str(w.s30.id)}
    )
    assert single.status_code == 429 and single.json()["code"] == "rate_limited"
