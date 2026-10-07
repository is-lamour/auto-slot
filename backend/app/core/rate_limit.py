"""Простой sliding-window лимитер в памяти процесса.

Достаточно для MVP с одним инстансом. При масштабировании на несколько воркеров/инстансов
лимиты нужно переносить на уровень прокси (Caddy/Nginx) или в Redis.
"""

import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request

from app.core.config import get_settings


class SlidingWindowLimiter:
    def __init__(self, limit: int, window_seconds: int) -> None:
        self.limit = limit
        self.window = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._last_gc = 0.0

    def peek(self, key: str, now: float | None = None) -> float | None:
        """Как hit, но запрос не регистрирует: None — лимит не исчерпан, иначе через сколько секунд повторить."""
        now = time.monotonic() if now is None else now
        q = self._hits.get(key)
        if q is None:
            return None
        while q and q[0] <= now - self.window:
            q.popleft()
        return q[0] + self.window - now if len(q) >= self.limit else None

    def hit(self, key: str, now: float | None = None) -> float | None:
        """Регистрирует запрос. Возвращает None, если можно, иначе — через сколько секунд повторить."""
        now = time.monotonic() if now is None else now
        q = self._hits[key]
        while q and q[0] <= now - self.window:
            q.popleft()
        if len(q) >= self.limit:
            return q[0] + self.window - now
        q.append(now)
        # Защита от разрастания словаря; не чаще раза в минуту, иначе под потоком с тысяч IP
        # полный обход выполнялся бы на каждом запросе
        if len(self._hits) > 10_000 and now - self._last_gc >= 60:
            self._last_gc = now
            self._gc(now)
        return None

    def _gc(self, now: float) -> None:
        for k in [k for k, q in self._hits.items() if not q or q[-1] <= now - self.window]:
            del self._hits[k]

    def reset(self) -> None:
        self._hits.clear()


_limiters: dict[str, SlidingWindowLimiter] = {}


def reset_all_limiters() -> None:
    for limiter in _limiters.values():
        limiter.reset()


def client_ip(request: Request) -> str:
    if get_settings().trust_proxy:
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _too_many(retry_after: float, detail: str) -> HTTPException:
    return HTTPException(status_code=429, detail=detail, headers={"Retry-After": str(int(retry_after) + 1)})


DAY_SECONDS = 24 * 60 * 60


class DailyBookingQuota:
    """Суточный лимит СОЗДАННЫХ записей с одного IP (неудачные попытки не считаются).

    check — зависимость эндпоинта: 429, если лимит исчерпан; consume вызывается после успешного создания.
    Счётчики в памяти процесса: рестарт их обнуляет (IP клиентов в БД не храним).
    """

    def __init__(self) -> None:
        self._limiter: SlidingWindowLimiter | None = None

    def _get(self) -> SlidingWindowLimiter:
        limit = get_settings().booking_daily_limit_per_ip
        if self._limiter is None or self._limiter.limit != limit:
            self._limiter = _limiters["book_daily"] = SlidingWindowLimiter(limit, DAY_SECONDS)
        return self._limiter

    async def check(self, request: Request) -> None:
        if not get_settings().rate_limit_enabled:
            return
        retry_after = self._get().peek(client_ip(request))
        if retry_after is not None:
            raise _too_many(retry_after, "С вашего адреса сегодня создано слишком много записей. Позвоните в СТО")

    def consume(self, request: Request) -> None:
        if get_settings().rate_limit_enabled:
            self._get().hit(client_ip(request))


booking_quota = DailyBookingQuota()


def rate_limit(name: str, limit: int, window_seconds: int):
    """Фабрика FastAPI-зависимости: не более `limit` запросов за окно с одного IP."""
    limiter = _limiters.setdefault(name, SlidingWindowLimiter(limit, window_seconds))

    async def dependency(request: Request) -> None:
        if not get_settings().rate_limit_enabled:
            return
        retry_after = limiter.hit(f"{name}:{client_ip(request)}")
        if retry_after is not None:
            raise _too_many(retry_after, "Слишком много запросов. Попробуйте чуть позже")

    return dependency
