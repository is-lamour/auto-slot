import pytest

from app.core.config import get_settings
from app.core.rate_limit import SlidingWindowLimiter
from tests.factories import booking_payload, make_world, next_weekday


def test_limiter_blocks_then_recovers():
    lim = SlidingWindowLimiter(limit=3, window_seconds=10)
    assert [lim.hit("ip", now=t) for t in (0, 1, 2)] == [None, None, None]
    retry = lim.hit("ip", now=3)
    assert retry is not None and 6.9 < retry <= 7.0  # окно освободится в t=10
    assert lim.hit("other-ip", now=3) is None  # лимит по IP независим
    assert lim.hit("ip", now=10.5) is None  # старый хит вышел из окна


@pytest.fixture
def limits_on(monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_enabled", True)


async def test_book_endpoint_returns_429_with_retry_after(client, session, limits_on):
    w = await make_world(session)
    day = next_weekday(1)
    codes, last = [], None
    for _ in range(12):
        last = await client.post("/api/v1/public/test-sto/book", json=booking_payload(w, day, "10:00", client_name="Иван"))
        codes.append(last.status_code)
    assert codes[:2] == [201, 201]  # 2 поста
    assert 429 in codes and codes.index(429) == 10  # лимит 10/мин срабатывает на 11-м запросе
    assert int(last.headers["retry-after"]) >= 1
