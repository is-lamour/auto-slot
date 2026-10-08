"""Региональные настройки СТО: валюты и подбор значений по коду страны телефона.

Список валют дублируется в frontend/src/lib/currency.ts (там же символы), часовые пояса — в
frontend/src/lib/timezones.ts. Символ валюты хранится только на frontend: backend отдаёт код (ISO 4217).
"""

from typing import Literal, get_args

Currency = Literal["KZT", "RUB", "KGS", "UZS", "BYN", "AZN", "GEL", "AMD", "TJS", "MDL", "TMT", "USD", "EUR"]
CURRENCIES: tuple[str, ...] = get_args(Currency)

DEFAULT_CURRENCY = "KZT"
DEFAULT_TIMEZONE = "Asia/Almaty"

# Часовые пояса, доступные в настройках СТО: СНГ и соседи, по возрастанию UTC-смещения.
# Все без перехода на летнее время — график хранится в местных часах, а записи в UTC.
ALLOWED_TIMEZONES: tuple[str, ...] = (
    "Europe/Moscow",  # Москва — UTC+3
    "Europe/Minsk",  # Минск — UTC+3
    "Asia/Baku",  # Баку — UTC+4
    "Asia/Tbilisi",  # Тбилиси — UTC+4
    "Asia/Yerevan",  # Ереван — UTC+4
    "Asia/Almaty",  # Казахстан — UTC+5 (по умолчанию)
    "Asia/Tashkent",  # Ташкент — UTC+5
    "Asia/Dushanbe",  # Душанбе — UTC+5
    "Asia/Ashgabat",  # Ашхабад — UTC+5
    "Asia/Bishkek",  # Бишкек — UTC+6
)

# Код страны телефона (без «+») -> (валюта, часовой пояс) по умолчанию.
# +7 — Казахстан и Россия под одним кодом: по умолчанию Казахстан, россиянин меняет валюту в настройках.
# Молдова: валюта MDL есть, а пояса нет — в Кишинёве летнее время, в список он не входит (см. выше),
# поэтому подставляется пояс по умолчанию, и владельцу придётся выбрать ближайший сам.
_BY_PHONE_CODE: dict[str, tuple[str, str]] = {
    "7": ("KZT", "Asia/Almaty"),
    "996": ("KGS", "Asia/Bishkek"),
    "998": ("UZS", "Asia/Tashkent"),
    "375": ("BYN", "Europe/Minsk"),
    "992": ("TJS", "Asia/Dushanbe"),
    "994": ("AZN", "Asia/Baku"),
    "995": ("GEL", "Asia/Tbilisi"),
    "374": ("AMD", "Asia/Yerevan"),
    "373": ("MDL", DEFAULT_TIMEZONE),
    "993": ("TMT", "Asia/Ashgabat"),
}


def region_for_phone(phone: str) -> tuple[str, str]:
    """(валюта, часовой пояс) по E.164-номеру; неизвестная страна — значения по умолчанию (KZT, Almaty)."""
    digits = phone.lstrip("+")
    for code in sorted(_BY_PHONE_CODE, key=len, reverse=True):
        if digits.startswith(code):
            return _BY_PHONE_CODE[code]
    return DEFAULT_CURRENCY, DEFAULT_TIMEZONE
