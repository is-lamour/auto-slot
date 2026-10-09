"""Простой sliding-window лимитер в памяти процесса.

Достаточно для MVP с одним инстансом. При масштабировании на несколько воркеров/инстансов
лимиты нужно переносить на уровень прокси (Caddy/Nginx) или в Redis.
"""

import time
from collections import defaultdict, deque

from fastapi import Request

from app.core.config import get_settings
from app.core.errors import RateLimited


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


class FailureGuard:
    """Лимит только на НЕУДАЧНЫЕ попытки с одного IP: успешные запросы счётчик не растят.

    check() стоит до проверки учётных данных (исчерпанный лимит отвечает 429, даже если ключ верный — иначе
    подбор не остановить), record() вызывают, когда проверка не прошла."""

    def __init__(self, name: str, limit: int, window_seconds: int, message: str) -> None:
        self.name = name
        self.message = message
        self._limiter = _limiters.setdefault(name, SlidingWindowLimiter(limit, window_seconds))

    def _key(self, request: Request) -> str:
        return f"{self.name}:{client_ip(request)}"

    def check(self, request: Request) -> None:
        if not get_settings().rate_limit_enabled:
            return
        retry_after = self._limiter.peek(self._key(request))
        if retry_after is not None:
            raise RateLimited(self.message, retry_after)

    def record(self, request: Request) -> None:
        if get_settings().rate_limit_enabled:
            self._limiter.hit(self._key(request))


def failure_guard(name: str, limit: int, window_seconds: int, message: str) -> FailureGuard:
    return FailureGuard(name, limit, window_seconds, message)


def rate_limit(name: str, limit: int, window_seconds: int):
    """Фабрика FastAPI-зависимости: не более `limit` запросов за окно с одного IP."""
    limiter = _limiters.setdefault(name, SlidingWindowLimiter(limit, window_seconds))

    async def dependency(request: Request) -> None:
        if not get_settings().rate_limit_enabled:
            return
        retry_after = limiter.hit(f"{name}:{client_ip(request)}")
        if retry_after is not None:
            raise RateLimited("Слишком много запросов. Попробуйте чуть позже", retry_after)

    return dependency
