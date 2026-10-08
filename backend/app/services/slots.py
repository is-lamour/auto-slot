"""Чистая математика слотов — без БД и без I/O, поэтому тестируется мгновенно.

Все интервалы полуоткрытые [start, end): запись 10:00–10:30 и 10:30–11:00 не пересекаются.
Все datetime — timezone-aware.
"""

from collections.abc import Hashable, Mapping, Sequence
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

Interval = tuple[datetime, datetime]
UTC = timezone.utc


def overlaps(a_start: datetime, a_end: datetime, b_start: datetime, b_end: datetime) -> bool:
    return a_start < b_end and b_start < a_end


def local_window(day: date, start: time, end: time, tz: ZoneInfo) -> Interval:
    """Рабочее окно (локальные часы) → интервал в UTC."""
    return (
        datetime.combine(day, start, tzinfo=tz).astimezone(UTC),
        datetime.combine(day, end, tzinfo=tz).astimezone(UTC),
    )


def working_time_between(windows: Sequence[Interval], start: datetime, end: datetime) -> timedelta:
    """Сколько рабочего времени (сумма пересечений с окнами) попало в [start, end)."""
    total = timedelta(0)
    for w_start, w_end in windows:
        overlap = min(w_end, end) - max(w_start, start)
        if overlap > timedelta(0):
            total += overlap
    return total


def free_bays_at(
    start: datetime,
    end: datetime,
    busy: Mapping[Hashable, Sequence[Interval]],
) -> list[Hashable]:
    """Посты (в порядке ключей `busy`), у которых нет пересечений с [start, end)."""
    return [
        bay
        for bay, intervals in busy.items()
        if not any(overlaps(start, end, b_start, b_end) for b_start, b_end in intervals)
    ]


def generate_slots(
    *,
    windows: Sequence[Interval],
    duration: timedelta,
    step: timedelta,
    busy: Mapping[Hashable, Sequence[Interval]],
    earliest: datetime,
) -> list[datetime]:
    """Свободные времена старта (UTC), по возрастанию.

    windows  — рабочие окна дня (несколько окон = перерыв между ними);
    duration — длительность услуги;
    step     — шаг сетки старта, считается от начала каждого окна;
    busy     — {пост: [занятые интервалы]}; слот свободен, если свободен ХОТЯ БЫ ОДИН пост;
    earliest — раньше этого момента стартовать нельзя (now + min_lead).
    """
    if step <= timedelta(0) or duration <= timedelta(0):
        raise ValueError("step and duration must be positive")

    starts: list[datetime] = []
    for w_start, w_end in sorted(windows):
        cursor = w_start
        while cursor + duration <= w_end:
            if cursor >= earliest and free_bays_at(cursor, cursor + duration, busy):
                starts.append(cursor)
            cursor += step
    return starts
