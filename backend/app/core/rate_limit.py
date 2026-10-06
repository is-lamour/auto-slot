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

    def hit(self, key: str, now: float | None = None) -> float | None:
        """Регистрирует запрос. Возвращает None, если можно, иначе — через сколько секунд повторить."""
        now = time.monotonic() if now is None else now
        q = self._hits[key]
        while q and q[0] <= now - self.window:
            q.popleft()
        if len(q) >= self.limit:
            return q[0] + self.window - now
        q.append(now)
        if len(self._hits) > 10_000:  # защита от разрастания словаря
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


def rate_limit(name: str, limit: int, window_seconds: int):
    """Фабрика FastAPI-зависимости: не более `limit` запросов за окно с одного IP."""
    limiter = _limiters.setdefault(name, SlidingWindowLimiter(limit, window_seconds))

    async def dependency(request: Request) -> None:
        if not get_settings().rate_limit_enabled:
            return
        retry_after = limiter.hit(f"{name}:{client_ip(request)}")
        if retry_after is not None:
            raise HTTPException(
                status_code=429,
                detail="Слишком много запросов. Попробуйте чуть позже",
                headers={"Retry-After": str(int(retry_after) + 1)},
            )

    return dependency
