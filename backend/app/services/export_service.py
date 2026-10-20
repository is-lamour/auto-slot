"""Выгрузка записей СТО в Excel (XLSX).

Строки собираются из AdminBooking — того же представления, что видит экран: маскирование телефона
(clients:view_phone, демо-сессия) и снимок услуги, цены и валюты записи берутся оттуда, а не считаются заново.
ExportRow и ExportMeta — только примитивы: файл собирается в отдельном потоке, когда сессия БД уже закрыта.
"""

import io
import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime, time
from typing import Literal
from urllib.parse import quote
from zoneinfo import ZoneInfo

import anyio
import anyio.to_thread
import xlsxwriter

from app.models import BookingSource, BookingStatus
from app.schemas.admin import AdminBooking

XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
# Больше — 422 export_too_large: сузить период. Период и так не длиннее 93 дней (admin.MAX_RANGE_DAYS)
EXPORT_MAX_ROWS = 10_000
# С этих символов Excel начинает формулу (\t и \r — так же, как в рекомендациях OWASP для CSV injection)
FORMULA_TRIGGERS = ("=", "+", "-", "@", "\t", "\r")
COMMENT_MAX_WIDTH = 60  # autofit растянул бы колонку под самый длинный комментарий

ExportLang = Literal["ru", "kk"]

# Символы валют — зеркало frontend/src/lib/currency.ts (паритет проверяет tests/test_admin_export.py)
CURRENCY_SYMBOLS: dict[str, str] = {
    "KZT": "₸", "RUB": "₽", "KGS": "сом", "UZS": "сум", "BYN": "Br", "AZN": "₼", "GEL": "₾",
    "AMD": "֏", "TJS": "смн", "MDL": "лей", "TMT": "m", "USD": "$", "EUR": "€",
}


@dataclass(frozen=True)
class Labels:
    sheet: str
    columns: tuple[str, ...]
    status: dict[BookingStatus, str]
    source: dict[BookingSource, str]


# Подписи совпадают с интерфейсом кабинета: status.*, bookings.fromWidget/manual, поля quick.* и card.* в
# frontend/src/locales/{ru,kk}/admin.json (паритет статусов и источников проверяется тестом)
LABELS: dict[str, Labels] = {
    "ru": Labels(
        sheet="Записи",
        columns=(
            "Дата", "Начало", "Конец", "Статус", "Пост", "Услуга", "Цена", "Валюта",
            "Клиент", "Телефон", "Автомобиль", "Госномер", "Комментарий", "Источник", "Создана",
        ),
        status={
            BookingStatus.PENDING: "Ждёт подтверждения",
            BookingStatus.CONFIRMED: "Подтверждена",
            BookingStatus.COMPLETED: "Завершена",
            BookingStatus.CANCELLED: "Отменена",
            BookingStatus.REJECTED: "Отклонена",
        },
        source={BookingSource.CLIENT_WIDGET: "С сайта", BookingSource.MANUAL_ADMIN: "Вручную"},
    ),
    "kk": Labels(
        sheet="Жазылулар",
        columns=(
            "Күні", "Басталуы", "Аяқталуы", "Мәртебе", "Пост", "Қызмет", "Бағасы", "Валюта",
            "Клиент", "Телефон", "Көлік", "Мемлекеттік нөмір", "Пікір", "Дереккөзі", "Жасалған уақыты",
        ),
        status={
            BookingStatus.PENDING: "Растауды күтуде",
            BookingStatus.CONFIRMED: "Расталды",
            BookingStatus.COMPLETED: "Аяқталды",
            BookingStatus.CANCELLED: "Бас тартылды",
            BookingStatus.REJECTED: "Қабылданбады",
        },
        source={BookingSource.CLIENT_WIDGET: "Сайттан", BookingSource.MANUAL_ADMIN: "Қолмен"},
    ),
}


@dataclass(frozen=True)
class ExportRow:
    day: date  # всё время — локальное время СТО, без пояса (Excel поясов не знает)
    start: time
    end: time
    status: BookingStatus
    source: BookingSource
    bay: str
    service: str
    price: int
    currency: str  # снимок записи, а не текущая валюта СТО
    client_name: str
    client_phone: str | None  # уже замаскирован, если у сессии нет clients:view_phone
    car: str | None
    plate: str | None
    comment: str | None
    created_at: datetime


@dataclass(frozen=True)
class ExportMeta:
    org_name: str
    org_slug: str
    from_date: date
    to_date: date
    lang: ExportLang


def to_export_rows(items: Sequence[AdminBooking], tz: ZoneInfo) -> list[ExportRow]:
    rows = []
    for b in items:
        start = b.start_time.astimezone(tz)
        rows.append(
            ExportRow(
                day=start.date(),
                start=start.time().replace(tzinfo=None),
                end=b.end_time.astimezone(tz).time().replace(tzinfo=None),
                status=b.status,
                source=b.source,
                bay=b.work_bay.name,
                service=b.service.name,
                price=b.service.price,
                currency=b.currency,
                client_name=b.client_name,
                client_phone=b.client_phone,
                car=b.car_brand_model,
                plate=b.car_plate,
                comment=b.comment,
                created_at=b.created_at.astimezone(tz).replace(tzinfo=None),
            )
        )
    return rows


def needs_quote_prefix(value: str) -> bool:
    """Строка, которую Excel при редактировании ячейки принял бы за формулу."""
    return value.startswith(FORMULA_TRIGGERS)


def currency_number_format(currency: str) -> str:
    """Числовой формат Excel с символом валюты: 12 000 ₸. Неизвестный код — сам код вместо символа."""
    symbol = CURRENCY_SYMBOLS.get(currency, currency).replace('"', "")
    return f'#,##0 "{symbol}"'


def export_filename(meta: ExportMeta) -> str:
    return f"autoslot-{meta.org_slug}-{meta.from_date.isoformat()}_{meta.to_date.isoformat()}.xlsx"


def content_disposition(filename: str) -> str:
    """attachment с ASCII-запасным именем и filename* (RFC 6266 / 5987) для имён не на латинице."""
    fallback = re.sub(r"[^A-Za-z0-9._-]", "_", filename)
    return f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{quote(filename)}"


def build_bookings_xlsx(rows: Sequence[ExportRow], meta: ExportMeta) -> bytes:
    """Файл XLSX целиком в памяти (при EXPORT_MAX_ROWS это доли мегабайта). Синхронно, нагружает CPU —
    из обработчика запроса только через build_bookings_xlsx_async."""
    labels = LABELS[meta.lang]
    buffer = io.BytesIO()
    workbook = xlsxwriter.Workbook(
        buffer,
        {
            "in_memory": True,
            # Защита от formula injection по умолчанию: даже write() не превратит строку в формулу или ссылку
            "strings_to_formulas": False,
            "strings_to_urls": False,
            "strings_to_numbers": False,
            "remove_timezone": True,
        },
    )
    workbook.set_properties(
        {"title": f"{meta.org_name}: {meta.from_date:%d.%m.%Y} — {meta.to_date:%d.%m.%Y}", "company": "AutoSlot"}
    )
    sheet = workbook.add_worksheet(labels.sheet)
    header = workbook.add_format({"bold": True, "bottom": 1, "bg_color": "#EEF1F4"})
    quoted = workbook.add_format({"quote_prefix": True})
    day_format = workbook.add_format({"num_format": "dd.mm.yyyy"})
    time_format = workbook.add_format({"num_format": "hh:mm"})
    stamp_format = workbook.add_format({"num_format": "dd.mm.yyyy hh:mm"})
    money = {c: workbook.add_format({"num_format": currency_number_format(c)}) for c in {r.currency for r in rows}}

    def text(row: int, col: int, value: str | None) -> None:
        # Только write_string: текст клиента из публичного виджета никогда не станет формулой. quote_prefix —
        # чтобы Excel не принял его за формулу и после правки ячейки; сам текст при этом не меняется
        if value:
            sheet.write_string(row, col, value, quoted if needs_quote_prefix(value) else None)

    sheet.write_row(0, 0, labels.columns, header)
    for i, r in enumerate(rows, start=1):
        sheet.write_datetime(i, 0, r.day, day_format)
        sheet.write_datetime(i, 1, r.start, time_format)
        sheet.write_datetime(i, 2, r.end, time_format)
        text(i, 3, labels.status[r.status])
        text(i, 4, r.bay)
        text(i, 5, r.service)
        sheet.write_number(i, 6, r.price, money[r.currency])
        text(i, 7, r.currency)
        text(i, 8, r.client_name)
        text(i, 9, r.client_phone)
        text(i, 10, r.car)
        text(i, 11, r.plate)
        text(i, 12, r.comment)
        text(i, 13, labels.source[r.source])
        sheet.write_datetime(i, 14, r.created_at, stamp_format)

    last_col = len(labels.columns) - 1
    sheet.freeze_panes(1, 0)
    sheet.autofilter(0, 0, max(len(rows), 1), last_col)
    sheet.autofit()
    sheet.set_column(12, 12, COMMENT_MAX_WIDTH)  # после autofit: длинный комментарий не растягивает лист
    workbook.close()
    return buffer.getvalue()


# Сборка XLSX — в отдельном потоке, иначе единственный event loop стоял бы на время сборки (виджет записи,
# вебхук Telegram). Свой лимит потоков, как у bcrypt (core/security.py): выгрузки не занимают весь пул anyio
XLSX_CONCURRENCY = 2
_xlsx_limiter: anyio.CapacityLimiter | None = None


def _limiter() -> anyio.CapacityLimiter:
    # Лениво: лимитер привязывается к работающему event loop
    global _xlsx_limiter
    if _xlsx_limiter is None:
        _xlsx_limiter = anyio.CapacityLimiter(XLSX_CONCURRENCY)
    return _xlsx_limiter


async def build_bookings_xlsx_async(rows: Sequence[ExportRow], meta: ExportMeta) -> bytes:
    return await anyio.to_thread.run_sync(build_bookings_xlsx, rows, meta, limiter=_limiter())
