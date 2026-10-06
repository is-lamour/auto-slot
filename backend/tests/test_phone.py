import pytest

from app.core.phone import format_phone, normalize_phone


@pytest.mark.parametrize(
    "raw",
    ["+7 701 123 45 67", "8 (701) 123-45-67", "87011234567", "7011234567", "+77011234567", " 8701 123 4567 "],
)
def test_normalize_ok(raw):
    assert normalize_phone(raw) == "+77011234567"


@pytest.mark.parametrize("raw", ["", "123", "+1 202 555 0100", "+7 701 123 45", "abcdefghij", "+7 701 123 45 67 8"])
def test_normalize_rejects_garbage(raw):
    with pytest.raises(ValueError):
        normalize_phone(raw)


def test_format_phone():
    assert format_phone("+77011234567") == "+7 701 123 45 67"
    assert format_phone("weird") == "weird"
