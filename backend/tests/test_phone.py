import pytest

from app.core.phone import format_phone, normalize_phone


@pytest.mark.parametrize(
    "raw",
    ["+7 701 123 45 67", "8 (701) 123-45-67", "87011234567", "7011234567", "+77011234567", " 8701 123 4567 "],
)
def test_normalize_ok(raw):
    assert normalize_phone(raw) == "+77011234567"


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("+996 555 123 456", "+996555123456"),
        ("996555123456", "+996555123456"),
        ("+998 90 123 45 67", "+998901234567"),
        ("+1 202 555 0100", "+12025550100"),
        ("+90 532 123 45 67", "+905321234567"),
    ],
)
def test_normalize_international(raw, expected):
    assert normalize_phone(raw) == expected


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "123",
        "+7 701 123 45",
        "+7 701 123 45 67 8",
        "+996 555 123",
        "+998 90 123 45 678",
        "+1234567",  # короче 8 цифр
        "+1234567890123456",  # длиннее 15 цифр
        "+0 701 123 45 67",
        "abcdefghij",
        "1 202 555 0100",  # чужой код без «+» не угадываем
    ],
)
def test_normalize_rejects_garbage(raw):
    with pytest.raises(ValueError):
        normalize_phone(raw)


def test_format_phone():
    assert format_phone("+77011234567") == "+7 701 123 45 67"
    assert format_phone("+996555123456") == "+996 555 123 456"
    assert format_phone("+998901234567") == "+998 90 123 45 67"
    assert format_phone("+12025550100") == "+12025550100"
    assert format_phone("weird") == "weird"
