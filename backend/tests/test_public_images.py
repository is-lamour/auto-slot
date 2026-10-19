"""P1-2: логотип и баннер — файлами с ETag и кэшем, а в GET /public/{slug} только ссылки вместо base64."""

import base64
import hashlib
import re
from contextlib import contextmanager

import pytest
from sqlalchemy import event, select, text

from app.core import database
from app.core.config import get_settings
from app.models import Organization
from tests.factories import make_world
from tests.test_admin_auth import auth_headers

BASE = "/api/v1/public/test-sto"
_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)
_JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 32
_WEBP = b"RIFF\x00\x00\x00\x00WEBP" + b"\x00" * 32
PNG = "data:image/png;base64," + base64.b64encode(_PNG).decode()
JPEG = "data:image/jpeg;base64," + base64.b64encode(_JPEG).decode()
WEBP = "data:image/webp;base64," + base64.b64encode(_WEBP).decode()


def sha(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


# Запрос, который тащит из БД саму картинку (а не CASE … для внешней ссылки)
HEAVY_SELECT = re.compile(r"SELECT\s+organizations\.(logo|banner)_url\b")


@contextmanager
def captured_sql():
    statements: list[str] = []

    def remember(_conn, _cursor, statement, *_args):
        statements.append(statement)

    engine = database.engine.sync_engine
    event.listen(engine, "before_cursor_execute", remember)
    try:
        yield statements
    finally:
        event.remove(engine, "before_cursor_execute", remember)


async def with_images(session, logo=None, banner=None):
    w = await make_world(session)
    w.org.logo_url, w.org.banner_url = logo, banner
    await session.commit()
    return w


# ───────────────────────── хэш ставится сам ─────────────────────────


async def test_hash_follows_image_on_assignment(session):
    w = await with_images(session, logo=PNG, banner="https://cdn.example.kz/b.jpg")
    assert w.org.logo_hash == sha(PNG)
    assert w.org.banner_hash is None  # внешняя ссылка — без хэша
    w.org.logo_url = None
    await session.commit()
    assert w.org.logo_hash is None


async def test_admin_upload_updates_hash_and_public_link(session, client):
    w = await make_world(session, chat_id=555_001)
    h = await auth_headers(client, session, w)
    r = await client.patch("/api/v1/admin/organization", json={"theme": {"logo_url": PNG}}, headers=h)
    assert r.status_code == 200
    first = (await client.get(BASE)).json()["theme"]["logoUrl"]
    assert first == f"{BASE}/logo?v={sha(PNG)}"

    await client.patch("/api/v1/admin/organization", json={"theme": {"logo_url": WEBP}}, headers=h)
    second = (await client.get(BASE)).json()["theme"]["logoUrl"]
    assert second == f"{BASE}/logo?v={sha(WEBP)}" != first  # новая картинка — новый адрес, кэш не мешает
    r = await client.get(second)
    assert r.headers["content-type"] == "image/webp" and r.content == _WEBP


async def test_migration_backfill_matches_python_hash(session):
    """0018 считает хэш в SQL: он обязан совпасть с image_hash, иначе ссылки после деплоя дадут 404 по ETag."""
    w = await with_images(session, logo=PNG, banner="https://cdn.example.kz/b.jpg")
    await session.execute(text("UPDATE organizations SET logo_hash = NULL, banner_hash = NULL"))
    await session.execute(
        text(
            "UPDATE organizations SET logo_hash = encode(sha256(convert_to(logo_url, 'UTF8')), 'hex') "
            "WHERE logo_url LIKE 'data:%'"
        )
    )
    await session.commit()
    row = (await session.execute(select(Organization.logo_hash, Organization.banner_hash).where(Organization.id == w.org.id))).one()
    assert row == (sha(PNG), None)


# ───────────────────────── GET /public/{slug} ─────────────────────────


async def test_public_org_returns_links_not_base64(session, client):
    await with_images(session, logo=PNG, banner=JPEG)
    with captured_sql() as sql:
        r = await client.get(BASE)
    assert r.status_code == 200
    assert "data:" not in r.text
    assert r.json()["theme"]["logoUrl"] == f"{BASE}/logo?v={sha(PNG)}"
    assert r.json()["theme"]["bannerUrl"] == f"{BASE}/banner?v={sha(JPEG)}"
    assert not [s for s in sql if HEAVY_SELECT.search(s)]  # base64 из БД не читали


async def test_external_https_links_are_passed_through(session, client):
    await with_images(session, logo="https://cdn.example.kz/logo.png")
    theme = (await client.get(BASE)).json()["theme"]
    assert theme["logoUrl"] == "https://cdn.example.kz/logo.png" and theme["bannerUrl"] is None
    assert (await client.get(f"{BASE}/logo")).status_code == 404  # файлом отдаём только загруженные картинки


async def test_no_images_gives_nulls(session, client):
    await with_images(session)
    theme = (await client.get(BASE)).json()["theme"]
    assert theme["logoUrl"] is None and theme["bannerUrl"] is None


# ───────────────────────── /logo и /banner ─────────────────────────


@pytest.mark.parametrize(("value", "raw", "mime"), [(PNG, _PNG, "image/png"), (JPEG, _JPEG, "image/jpeg"), (WEBP, _WEBP, "image/webp")])
async def test_image_is_served_as_file_with_cache_headers(session, client, value, raw, mime):
    await with_images(session, logo=value, banner=value)
    for kind in ("logo", "banner"):
        r = await client.get(f"{BASE}/{kind}", params={"v": sha(value)})
        assert r.status_code == 200
        assert r.headers["content-type"] == mime and r.content == raw
        assert r.headers["etag"] == f'"{sha(value)}"'
        assert r.headers["cache-control"] == "public, max-age=86400"


@pytest.mark.parametrize("header", ['"{h}"', 'W/"{h}"', '"other", "{h}"', "*"])
async def test_if_none_match_gives_304_without_reading_the_image(session, client, header):
    await with_images(session, logo=PNG)
    with captured_sql() as sql:
        r = await client.get(f"{BASE}/logo", headers={"If-None-Match": header.format(h=sha(PNG))})
    assert r.status_code == 304 and r.content == b""
    assert r.headers["etag"] == f'"{sha(PNG)}"' and r.headers["cache-control"] == "public, max-age=86400"
    assert not [s for s in sql if HEAVY_SELECT.search(s)]


async def test_stale_etag_gets_the_new_image(session, client):
    await with_images(session, logo=PNG)
    r = await client.get(f"{BASE}/logo", headers={"If-None-Match": '"0000"'})
    assert r.status_code == 200 and r.content == _PNG


async def test_missing_image_unknown_and_inactive_org_are_404(session, client):
    w = await with_images(session, logo=PNG)
    assert (await client.get(f"{BASE}/banner")).status_code == 404  # баннера нет
    assert (await client.get("/api/v1/public/nope/logo")).status_code == 404
    w.org.is_active = False
    await session.commit()
    r = await client.get(f"{BASE}/logo")
    assert r.status_code == 404 and r.json()["code"] == "not_found"  # отключённое СТО неотличимо от несуществующего


# ───────────────────────── лимиты ─────────────────────────


@pytest.fixture
def limits_on(monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_enabled", True)


async def test_public_org_rate_limit_60_per_minute(session, client, limits_on):
    await with_images(session)
    codes = [(await client.get(BASE)).status_code for _ in range(61)]
    assert codes[:60] == [200] * 60 and codes[60] == 429


async def test_images_have_their_own_limit_120_per_minute(session, client, limits_on):
    """Логотип и баннер не съедают лимит страницы: 120 картинок, и страница СТО всё ещё открывается."""
    await with_images(session, logo=PNG, banner=JPEG)
    codes = [(await client.get(f"{BASE}/{'logo' if i % 2 else 'banner'}")).status_code for i in range(121)]
    assert codes[:120] == [200] * 120 and codes[120] == 429
    assert (await client.get(BASE)).status_code == 200
