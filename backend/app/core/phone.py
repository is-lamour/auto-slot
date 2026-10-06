import re

_E164_KZ = re.compile(r"^\+7\d{10}$")


def normalize_phone(raw: str) -> str:
    """'8 (701) 123-45-67' | '+7 701 123 45 67' | '7011234567' → '+77011234567'.

    Бросает ValueError, если это не 10-значный номер РК/РФ (+7).
    """
    digits = re.sub(r"\D", "", raw)
    if len(digits) == 11 and digits[0] in "78":
        digits = digits[1:]
    if len(digits) != 10:
        raise ValueError("Укажите номер в формате +7 XXX XXX XX XX")
    phone = "+7" + digits
    if not _E164_KZ.match(phone):
        raise ValueError("Некорректный номер телефона")
    return phone


def format_phone(phone: str) -> str:
    """+77011234567 → +7 701 123 45 67 (для сообщений)."""
    if _E164_KZ.match(phone):
        d = phone[2:]
        return f"+7 {d[:3]} {d[3:6]} {d[6:8]} {d[8:]}"
    return phone
