"""GET /api/v1/admin/bookings/export: выгрузка записей активного филиала в XLSX (app/services/export_service.py)."""

import datetime as dt
import io
import json
import re
import threading
import uuid
from pathlib import Path

import openpyxl
import pytest

from app.core import database
from app.core.config import get_settings
from app.core.permissions import BOOKINGS_READ, BOOKINGS_WRITE
from app.core.regions import CURRENCIES
from app.models import BookingSource, BookingStatus, UserRole
from app.services import export_service
from app.services.auth_service import token_for_user
from app.services.export_service import LABELS, content_disposition, currency_number_format, needs_quote_prefix
from tests.factories import local_dt, make_booking, make_company, make_user, make_world, next_weekday, user_headers
from tests.test_admin_auth import auth_headers

URL = "/api/v1/admin/bookings/export"
ROOT = Path(__file__).resolve().parents[2]
DAY = next_weekday(2)  # среда
PERIOD = {"from_date": DAY.isoformat(), "to_date": DAY.isoformat()}

COL = {name: i for i, name in enumerate(LABELS["ru"].columns)}  # индекс колонки по русскому заголовку


def sheet(response):
    assert response.status_code == 200, response.text
    return openpyxl.load_workbook(io.BytesIO(response.content)).active


def data_rows(response) -> list[tuple]:
    return list(sheet(response).iter_rows(min_row=2, values_only=True))


def column(response, name: str) -> list:
    return [row[COL[name]] for row in data_rows(response)]


# ───────────────────────────── файл и заголовки ответа ─────────────────────────────


async def test_export_returns_xlsx_with_download_headers(session, client):
    w = await make_world(session)
    await make_booking(session, w, start=local_dt(DAY, "10:00"))
    r = await client.get(URL, params=PERIOD, headers=await auth_headers(client, session, w))
    assert r.status_code == 200
    assert r.headers["content-type"] == export_service.XLSX_MIME
    name = f"autoslot-test-sto-{DAY.isoformat()}_{DAY.isoformat()}.xlsx"
    assert r.headers["content-disposition"] == f"attachment; filename=\"{name}\"; filename*=UTF-8''{name}"
    assert r.headers["cache-control"] == "no-store"
    ws = sheet(r)
    assert ws.title == "Записи"
    assert [c.value for c in ws[1]] == list(LABELS["ru"].columns)
    assert ws.freeze_panes == "A2" and ws.auto_filter.ref == "A1:O2"


async def test_row_values_and_cell_types(session, client):
    w = await make_world(session)
    await make_booking(
        session, w, bay=1, service=w.s60, start=local_dt(DAY, "10:00"), status=BookingStatus.CONFIRMED,
        client_name="Асхат", car_plate="123ABC02", comment="Стучит подвеска",
    )
    r = await client.get(URL, params=PERIOD, headers=await auth_headers(client, session, w))
    ws = sheet(r)
    row = {name: ws.cell(2, i + 1) for name, i in COL.items()}
    assert row["Дата"].value == dt.datetime.combine(DAY, dt.time()) and row["Дата"].number_format == "dd.mm.yyyy"
    assert (row["Начало"].value, row["Конец"].value) == (dt.time(10), dt.time(11))
    assert row["Статус"].value == "Подтверждена"
    assert (row["Пост"].value, row["Услуга"].value) == ("Подъемник 2", "Переобувка")
    assert row["Цена"].value == 14000 and row["Цена"].data_type == "n"  # число: Excel сможет сложить
    assert row["Цена"].number_format == '#,##0 "₸"' and row["Валюта"].value == "KZT"
    assert (row["Клиент"].value, row["Телефон"].value) == ("Асхат", "+77011234567")
    assert (row["Автомобиль"].value, row["Госномер"].value) == ("Toyota Camry 70, 2021", "123ABC02")
    assert row["Комментарий"].value == "Стучит подвеска" and row["Источник"].value == "С сайта"
    assert isinstance(row["Создана"].value, dt.datetime)


async def test_empty_period_gives_header_only(session, client):
    w = await make_world(session)
    r = await client.get(URL, params=PERIOD, headers=await auth_headers(client, session, w))
    assert data_rows(r) == []


# ───────────────────────────── изоляция СТО и филиалов ─────────────────────────────


async def test_station_never_sees_another_stations_bookings(session, client):
    a = await make_world(session, slug="sto-a")
    b = await make_world(session, slug="sto-b")
    await make_booking(session, a, start=local_dt(DAY, "10:00"), client_name="Клиент А")
    await make_booking(session, b, start=local_dt(DAY, "10:00"), client_name="Клиент Б")
    r = await client.get(URL, params=PERIOD, headers=await auth_headers(client, session, a))
    assert column(r, "Клиент") == ["Клиент А"]
    assert "sto-a" in r.headers["content-disposition"]


async def test_network_owner_exports_only_the_active_branch(session, client):
    company = await make_company(session)
    first = await make_world(session, slug="branch-1", company_id=company.id)
    second = await make_world(session, slug="branch-2", company_id=company.id)
    await make_booking(session, first, start=local_dt(DAY, "10:00"), client_name="Первый филиал")
    await make_booking(session, second, start=local_dt(DAY, "10:00"), client_name="Второй филиал")
    owner = await make_user(session, company=company)

    r = await client.get(URL, params=PERIOD, headers=user_headers(owner, second.org))
    assert column(r, "Клиент") == ["Второй филиал"]
    r = await client.get(URL, params=PERIOD, headers=user_headers(owner))  # без заголовка — первый филиал
    assert column(r, "Клиент") == ["Первый филиал"]

    stranger = await make_world(session, slug="other-network")
    r = await client.get(URL, params=PERIOD, headers=user_headers(owner, stranger.org))
    assert r.status_code == 403 and r.json()["code"] == "forbidden_branch"


async def test_branch_header_is_ignored_for_a_single_station_employee(session, client):
    a = await make_world(session, slug="sto-a")
    b = await make_world(session, slug="sto-b")
    await make_booking(session, a, start=local_dt(DAY, "10:00"), client_name="Свой")
    await make_booking(session, b, start=local_dt(DAY, "10:00"), client_name="Чужой")
    manager = await make_user(session, role=UserRole.MANAGER, org=a.org)
    r = await client.get(URL, params=PERIOD, headers=user_headers(manager, b.org))
    assert column(r, "Клиент") == ["Свой"]


# ───────────────────────────── права и маскирование ─────────────────────────────


async def test_requires_login(client):
    r = await client.get(URL, params=PERIOD)
    assert r.status_code == 401


async def test_requires_bookings_read(session, client):
    w = await make_world(session)
    user = await make_user(session, role=UserRole.MASTER, org=w.org, permissions=[BOOKINGS_WRITE])
    r = await client.get(URL, params=PERIOD, headers=user_headers(user))
    assert r.status_code == 403 and r.json()["code"] == "permission_denied"


async def test_phone_is_masked_without_view_phone_permission(session, client):
    w = await make_world(session)
    await make_booking(session, w, start=local_dt(DAY, "10:00"))
    master = await make_user(session, role=UserRole.MASTER, org=w.org, permissions=[BOOKINGS_READ])
    r = await client.get(URL, params=PERIOD, headers=user_headers(master))
    assert column(r, "Телефон") == ["+770••••••67"]


async def test_demo_session_can_export_but_phones_are_masked(session, client):
    w = await make_world(session)
    await make_booking(session, w, start=local_dt(DAY, "10:00"))
    owner = await make_user(session, org=w.org)
    token, _ = token_for_user(owner, demo=True)
    r = await client.get(URL, params=PERIOD, headers={"Authorization": f"Bearer {token}"})
    assert column(r, "Телефон") == ["+770••••••67"]


# ───────────────────────────── formula injection ─────────────────────────────


@pytest.mark.parametrize(
    ("value", "expected"),
    [("=1+1", True), ("+77011234567", True), ("-5", True), ("@SUM(A1)", True), ("\tx", True), ("\rx", True),
     ("Асхат", False), ("a=b", False), (" =1", False), ("", False)],
)
def test_needs_quote_prefix(value, expected):
    assert needs_quote_prefix(value) is expected


async def test_client_text_never_becomes_a_formula(session, client):
    w = await make_world(session)
    evil = '=HYPERLINK("http://evil.example","Нажмите")'
    await make_booking(
        session, w, start=local_dt(DAY, "10:00"), client_name=evil, car_brand_model="-2+3", comment="@SUM(1+1)",
        car_plate="123ABC02",
    )
    ws = sheet(await client.get(URL, params=PERIOD, headers=await auth_headers(client, session, w)))
    cell = lambda name: ws.cell(2, COL[name] + 1)  # noqa: E731
    for name, value in (("Клиент", evil), ("Автомобиль", "-2+3"), ("Комментарий", "@SUM(1+1)")):
        assert cell(name).data_type == "s" and cell(name).value == value, name  # строка, текст не тронут
        assert cell(name).quotePrefix, name  # и после правки ячейки Excel не примет её за формулу
    assert cell("Телефон").value == "+77011234567" and cell("Телефон").quotePrefix  # «+» тоже: номер не портится
    assert cell("Госномер").value == "123ABC02" and not cell("Госномер").quotePrefix


# ───────────────────────────── валюта, время, язык ─────────────────────────────


async def test_currency_comes_from_each_booking_snapshot(session, client):
    w = await make_world(session, currency="RUB")
    await make_booking(session, w, start=local_dt(DAY, "10:00"))  # снимок — валюта СТО: RUB
    await make_booking(session, w, bay=1, start=local_dt(DAY, "11:00"), currency="KZT")  # до смены валюты
    ws = sheet(await client.get(URL, params=PERIOD, headers=await auth_headers(client, session, w)))
    price = COL["Цена"] + 1
    assert [ws.cell(i, price).number_format for i in (2, 3)] == ['#,##0 "₽"', '#,##0 "₸"']
    assert [ws.cell(i, COL["Валюта"] + 1).value for i in (2, 3)] == ["RUB", "KZT"]


def test_every_currency_has_the_frontend_symbol():
    source = (ROOT / "frontend/src/lib/currency.ts").read_text(encoding="utf-8")
    frontend = dict(re.findall(r'code: "(\w+)", symbol: "([^"]+)"', source))
    assert frontend == export_service.CURRENCY_SYMBOLS
    assert set(CURRENCIES) == set(frontend)
    assert currency_number_format("KGS") == '#,##0 "сом"'


async def test_times_are_in_station_timezone(session, client):
    w = await make_world(session, timezone="Europe/Moscow")  # UTC+3, Алматы UTC+5
    await make_booking(session, w, start=local_dt(DAY, "12:00"))
    r = await client.get(URL, params=PERIOD, headers=await auth_headers(client, session, w))
    row = data_rows(r)[0]
    assert (row[COL["Начало"]], row[COL["Конец"]]) == (dt.time(10), dt.time(10, 30))
    assert row[COL["Дата"]] == dt.datetime.combine(DAY, dt.time())


async def test_day_boundary_uses_station_timezone(session, client):
    w = await make_world(session)
    await make_booking(session, w, start=local_dt(DAY, "00:30"))  # по UTC это ещё вчера
    r = await client.get(URL, params=PERIOD, headers=await auth_headers(client, session, w))
    row = data_rows(r)[0]
    assert row[COL["Дата"]] == dt.datetime.combine(DAY, dt.time()) and row[COL["Начало"]] == dt.time(0, 30)


async def test_kazakh_headers_statuses_and_sources(session, client):
    w = await make_world(session)
    await make_booking(session, w, start=local_dt(DAY, "10:00"), status=BookingStatus.CANCELLED,
                       source=BookingSource.MANUAL_ADMIN)
    ws = sheet(await client.get(URL, params={**PERIOD, "lang": "kk"}, headers=await auth_headers(client, session, w)))
    assert ws.title == "Жазылулар" and ws.cell(1, 1).value == "Күні"
    assert ws.cell(2, COL["Статус"] + 1).value == "Бас тартылды"
    assert ws.cell(2, COL["Источник"] + 1).value == "Қолмен"


def test_labels_match_the_admin_interface():
    for lang, labels in LABELS.items():
        ui = json.loads((ROOT / f"frontend/src/locales/{lang}/admin.json").read_text(encoding="utf-8"))
        assert {s.value: text for s, text in labels.status.items()} == ui["status"], lang
        assert labels.source == {
            BookingSource.CLIENT_WIDGET: ui["bookings"]["fromWidget"],
            BookingSource.MANUAL_ADMIN: ui["bookings"]["manual"],
        }, lang
        columns = dict(zip(LABELS["ru"].columns, labels.columns, strict=True))
        for ru_name, key in (("Пост", "quick.bay"), ("Услуга", "quick.service"), ("Клиент", "card.client"),
                             ("Телефон", "card.phone"), ("Автомобиль", "quick.car"), ("Госномер", "quick.plate"),
                             ("Комментарий", "quick.comment"), ("Дата", "quick.date")):
            section, name = key.split(".")
            assert columns[ru_name] == ui[section][name], (lang, key)


# ───────────────────────────── фильтры и лимиты ─────────────────────────────


async def test_status_and_bay_filters(session, client):
    w = await make_world(session)
    await make_booking(session, w, start=local_dt(DAY, "10:00"), status=BookingStatus.COMPLETED, client_name="Завершён")
    await make_booking(session, w, bay=1, start=local_dt(DAY, "11:00"), client_name="Ждёт")
    h = await auth_headers(client, session, w)
    r = await client.get(URL, params={**PERIOD, "status": ["completed"]}, headers=h)
    assert column(r, "Клиент") == ["Завершён"]
    r = await client.get(URL, params={**PERIOD, "work_bay_id": str(w.bays[1].id)}, headers=h)
    assert column(r, "Клиент") == ["Ждёт"]
    r = await client.get(URL, params=PERIOD, headers=h)
    assert column(r, "Клиент") == ["Завершён", "Ждёт"]  # без фильтра — все статусы, по времени


@pytest.mark.parametrize(
    "params",
    [
        {"from_date": "2030-02-02", "to_date": "2030-02-01"},
        {"from_date": "2030-01-01", "to_date": "2030-04-04"},  # 94 дня
        {**PERIOD, "lang": "en"},
        {**PERIOD, "status": "bogus"},
    ],
)
async def test_invalid_parameters_give_422(session, client, params):
    w = await make_world(session)
    r = await client.get(URL, params=params, headers=await auth_headers(client, session, w))
    assert r.status_code == 422


async def test_93_days_is_allowed(session, client):
    w = await make_world(session)
    r = await client.get(URL, params={"from_date": "2030-01-01", "to_date": "2030-04-03"},
                         headers=await auth_headers(client, session, w))
    assert r.status_code == 200


async def test_too_many_rows_gives_export_too_large(session, client, monkeypatch):
    monkeypatch.setattr(export_service, "EXPORT_MAX_ROWS", 2)
    w = await make_world(session)
    for i, hhmm in enumerate(("10:00", "11:00")):
        await make_booking(session, w, bay=i % 2, start=local_dt(DAY, hhmm))
    h = await auth_headers(client, session, w)
    assert (await client.get(URL, params=PERIOD, headers=h)).status_code == 200  # ровно лимит — можно
    await make_booking(session, w, start=local_dt(DAY, "12:00"))
    r = await client.get(URL, params=PERIOD, headers=h)
    assert r.status_code == 422 and r.json()["code"] == "export_too_large"


async def test_rate_limit_ten_per_minute(session, client, monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_enabled", True)
    w = await make_world(session)
    h = await auth_headers(client, session, w)
    for _ in range(10):
        assert (await client.get(URL, params=PERIOD, headers=h)).status_code == 200
    r = await client.get(URL, params=PERIOD, headers=h)
    assert r.status_code == 429 and r.json()["code"] == "rate_limited"


# ───────────────────────────── соединение с БД и поток ─────────────────────────────


async def test_connection_is_back_in_pool_and_file_is_built_in_a_worker_thread(session, client, monkeypatch):
    w = await make_world(session)
    await make_booking(session, w, start=local_dt(DAY, "10:00"))
    h = await auth_headers(client, session, w)
    await session.close()  # соединение теста — тоже в пул: дальше считаем только соединения запроса
    baseline = database.engine.pool.checkedout()
    seen: dict = {}
    build = export_service.build_bookings_xlsx

    def spy(rows, meta):
        seen["checked_out"] = database.engine.pool.checkedout()
        seen["thread"] = threading.current_thread()
        return build(rows, meta)

    monkeypatch.setattr(export_service, "build_bookings_xlsx", spy)
    r = await client.get(URL, params=PERIOD, headers=h)
    assert r.status_code == 200 and len(data_rows(r)) == 1
    assert seen["checked_out"] == baseline  # запрос уже вернул соединение, хотя ответ ещё не отправлен
    assert seen["thread"] is not threading.main_thread()


def test_content_disposition_has_ascii_fallback_for_non_latin_names():
    header = content_disposition("выгрузка 1.xlsx")
    assert header.startswith('attachment; filename="')
    fallback = re.search(r'filename="([^"]+)"', header).group(1)
    assert fallback.isascii() and fallback.endswith("_1.xlsx")
    assert "filename*=UTF-8''%D0%B2%D1%8B%D0%B3%D1%80%D1%83%D0%B7%D0%BA%D0%B0%201.xlsx" in header


async def test_unknown_work_bay_gives_empty_file_not_another_stations_data(session, client):
    a = await make_world(session, slug="sto-a")
    b = await make_world(session, slug="sto-b")
    await make_booking(session, b, start=local_dt(DAY, "10:00"))
    h = await auth_headers(client, session, a)
    for bay in (str(b.bays[0].id), str(uuid.uuid4())):  # пост чужого СТО фильтр не открывает
        assert data_rows(await client.get(URL, params={**PERIOD, "work_bay_id": bay}, headers=h)) == []
