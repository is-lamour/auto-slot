"""Чистая математика слотов: без БД."""

import datetime as dt
from zoneinfo import ZoneInfo

import pytest

from app.services.slots import free_bays_at, generate_slots, local_window, overlaps

UTC = dt.timezone.utc
D = dt.date(2030, 1, 15)


def t(hhmm: str) -> dt.datetime:
    h, m = map(int, hhmm.split(":"))
    return dt.datetime(2030, 1, 15, h, m, tzinfo=UTC)


def hhmm(starts) -> list[str]:
    return [s.strftime("%H:%M") for s in starts]


MIN30 = dt.timedelta(minutes=30)
MIN60 = dt.timedelta(minutes=60)
LONG_AGO = dt.datetime(2000, 1, 1, tzinfo=UTC)


def slots(windows, duration=MIN30, busy=None, step=MIN30, earliest=LONG_AGO):
    return hhmm(
        generate_slots(
            windows=windows, duration=duration, step=step, busy={"bay": []} if busy is None else busy, earliest=earliest
        )
    )


def test_basic_grid():
    assert slots([(t("09:00"), t("12:00"))]) == ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30"]


def test_long_service_cannot_start_where_it_does_not_fit():
    assert slots([(t("09:00"), t("12:00"))], duration=MIN60) == ["09:00", "09:30", "10:00", "10:30", "11:00"]


def test_boundaries_are_half_open():
    assert overlaps(t("10:00"), t("10:30"), t("10:30"), t("11:00")) is False
    assert overlaps(t("10:00"), t("10:31"), t("10:30"), t("11:00")) is True


def test_adjacent_booking_does_not_block_neighbours():
    busy = {"bay": [(t("10:00"), t("10:30"))]}
    result = slots([(t("09:00"), t("11:00"))], busy=busy)
    assert result == ["09:00", "09:30", "10:30"]


def test_long_service_blocked_by_overlapping_booking():
    busy = {"bay": [(t("10:30"), t("11:00"))]}
    result = slots([(t("09:00"), t("12:00"))], duration=MIN60, busy=busy)
    # 09:30–10:30 ок (стык), 10:00–11:00 и 10:30–11:30 пересекают, 11:00–12:00 ок
    assert result == ["09:00", "09:30", "11:00"]


def test_slot_available_if_any_bay_is_free():
    busy = {"a": [(t("10:00"), t("10:30"))], "b": []}
    assert "10:00" in slots([(t("09:00"), t("11:00"))], busy=busy)


def test_slot_removed_when_all_bays_busy():
    busy = {"a": [(t("10:00"), t("10:30"))], "b": [(t("10:00"), t("11:00"))]}
    result = slots([(t("09:00"), t("11:00"))], busy=busy)
    assert "10:00" not in result and "09:30" in result and "10:30" in result


def test_earliest_cutoff_excludes_past_and_lead_time():
    result = slots([(t("09:00"), t("11:00"))], earliest=t("10:00"))
    assert result == ["10:00", "10:30"]


def test_lunch_break_two_windows():
    windows = [(t("09:00"), t("13:00")), (t("14:00"), t("16:00"))]
    result = slots(windows, duration=MIN60)
    assert "12:00" in result  # 12:00–13:00 влезает
    assert "12:30" not in result and "13:00" not in result  # заходит на обед
    assert result[-1] == "15:00"


def test_no_bays_or_no_windows_gives_empty():
    assert slots([(t("09:00"), t("12:00"))], busy={}) == []
    assert slots([]) == []


def test_step_can_differ_from_duration():
    result = slots([(t("09:00"), t("11:00"))], duration=dt.timedelta(minutes=45), step=dt.timedelta(minutes=15))
    assert result[0] == "09:00" and result[-1] == "10:15"


def test_invalid_step_or_duration_raises():
    with pytest.raises(ValueError):
        slots([(t("09:00"), t("12:00"))], step=dt.timedelta(0))
    with pytest.raises(ValueError):
        slots([(t("09:00"), t("12:00"))], duration=dt.timedelta(0))


def test_free_bays_keep_order():
    busy = {"a": [(t("10:00"), t("11:00"))], "b": [], "c": []}
    assert free_bays_at(t("10:00"), t("10:30"), busy) == ["b", "c"]


def test_local_window_converts_almaty_to_utc():
    start, end = local_window(D, dt.time(9), dt.time(20), ZoneInfo("Asia/Almaty"))
    assert start == dt.datetime(2030, 1, 15, 4, 0, tzinfo=UTC)  # UTC+5
    assert end == dt.datetime(2030, 1, 15, 15, 0, tzinfo=UTC)
