import re

_E164 = re.compile(r"^\+[1-9]\d{7,14}$")

# Код страны → полная длина номера в цифрах (с кодом). Для остальных стран — общий E.164: 8–15 цифр
_FIXED_LENGTH = {
    "7": 11, "996": 12, "998": 12,  # КЗ/РФ, Кыргызстан, Узбекистан
    "375": 12, "992": 12, "994": 12, "995": 12,  # Беларусь, Таджикистан, Азербайджан, Грузия
    "374": 11, "373": 11, "993": 11,  # Армения, Молдова, Туркменистан
}
# Группировка цифр национальной части для сообщений (должна совпадать с frontend/src/lib/phone.ts)
_GROUPS = {
    "375": (2, 3, 2, 2), "992": (2, 3, 2, 2), "994": (2, 3, 2, 2), "995": (3, 2, 2, 2),
    "374": (2, 3, 3), "373": (2, 3, 3), "993": (2, 6),
}
_BAD_FORMAT ="Укажите номер в международном формате, например +7 701 123 45 67"


def _country_code(digits: str) -> str | None:
    for code in _FIXED_LENGTH:
        if digits.startswith(code):
            return code
    return None


def normalize_phone(raw: str) -> str:
    """Приводит номер к E.164.

    '8 (701) 123-45-67' | '+7 701 123 45 67' | '7011234567' → '+77011234567' (РК/РФ, как раньше);
    '+996 555 123 456' → '+996555123456'; '+998 90 123 45 67' → '+998901234567';
    любой другой международный номер — только с «+» (8–15 цифр).
    Бросает ValueError, если номер некорректен.
    """
    digits = re.sub(r"\D", "", raw)
    if raw.strip().startswith("+"):
        code = _country_code(digits)
        if code is not None and len(digits) != _FIXED_LENGTH[code]:
            raise ValueError(_BAD_FORMAT)
        phone = "+" + digits
    else:
        # Без «+»: прежние правила для +7 (10 цифр, либо 11 с ведущей 7/8) и полный номер +996/+998
        if len(digits) == 11 and digits[0] in "78":
            digits = digits[1:]
        if len(digits) == 10:
            phone = "+7" + digits
        elif digits.startswith(("996", "998")) and len(digits) == 12:
            phone = "+" + digits
        else:
            raise ValueError(_BAD_FORMAT)
    if not _E164.match(phone):
        raise ValueError("Некорректный номер телефона")
    return phone


def format_phone(phone: str) -> str:
    """+77011234567 → +7 701 123 45 67; +996555123456 → +996 555 123 456 (для сообщений)."""
    if re.fullmatch(r"\+7\d{10}", phone):
        d = phone[2:]
        return f"+7 {d[:3]} {d[3:6]} {d[6:8]} {d[8:]}"
    if re.fullmatch(r"\+996\d{9}", phone):
        d = phone[4:]
        return f"+996 {d[:3]} {d[3:6]} {d[6:]}"
    if re.fullmatch(r"\+998\d{9}", phone):
        d = phone[4:]
        return f"+998 {d[:2]} {d[2:5]} {d[5:7]} {d[7:]}"
    # Остальные страны региона: (код, группы цифр национальной части)
    for code, groups in _GROUPS.items():
        if re.fullmatch(rf"\+{code}\d{{{sum(groups)}}}", phone):
            d, parts, pos = phone[len(code) + 1 :], [], 0
            for g in groups:
                parts.append(d[pos : pos + g])
                pos += g
            return f"+{code} " + " ".join(parts)
    return phone


def mask_phone(phone: str) -> str:
    """+77011234567 -> +770••••••67: оставляем код страны и последние две цифры (для сотрудников без права
    clients:view_phone). Настоящий номер на клиент не уходит вообще."""
    if len(phone) <= 6:
        return "•" * len(phone)
    return phone[:4] + "•" * (len(phone) - 6) + phone[-2:]
