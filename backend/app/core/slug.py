"""Правила slug СТО (адрес страницы записи /b/<slug>): одни и те же при создании и при редактировании."""

import re

SLUG_MIN = 3
SLUG_MAX = 40
SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")

# Первые сегменты путей сайта и API: slug с таким именем перекрыл бы служебную страницу
RESERVED_SLUGS = frozenset({"admin", "superadmin", "api", "auth", "public", "health", "static", "b", "t", "login", "assets"})

SLUG_FORMAT_MESSAGE = (
    f"slug: латиница a-z, цифры и одиночные дефисы между ними, {SLUG_MIN}–{SLUG_MAX} символов"
)


def check_slug_format(value: str) -> str:
    """Формат и длина. Значение не нормализуется: регистр и пробелы приводит к себе вызывающий, если это уместно."""
    if not (SLUG_MIN <= len(value) <= SLUG_MAX) or not SLUG_RE.match(value):
        raise ValueError(SLUG_FORMAT_MESSAGE)
    return value
