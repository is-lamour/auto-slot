from pathlib import Path

import pytest

from app.core.config import Settings


def test_empty_telegram_token_means_disabled(monkeypatch):
    # Регрессия: пустой TELEGRAM_BOT_TOKEN= из .env.example не должен «включать» бота
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "")
    assert Settings(_env_file=None).telegram_enabled is False
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "123456:ABC")
    assert Settings(_env_file=None).telegram_enabled is True


# ─────────────── демо-вход: флаг читается из окружения, а окружение доходит до контейнера ───────────────


def test_demo_login_flag_defaults_to_off(monkeypatch):
    for name in ("DEMO_LOGIN_ENABLED", "DEMO_ORG_SLUG"):
        monkeypatch.delenv(name, raising=False)
    s = Settings(_env_file=None)
    assert s.demo_login_enabled is False and s.demo_org_slug == "test-sto"


@pytest.mark.parametrize("raw", ["true", "True", "TRUE", "1", "yes", "on"])
def test_demo_login_flag_accepts_the_usual_truthy_strings(monkeypatch, raw):
    monkeypatch.setenv("DEMO_LOGIN_ENABLED", raw)
    assert Settings(_env_file=None).demo_login_enabled is True


@pytest.mark.parametrize("raw", ["false", "False", "0", "no", "off"])
def test_demo_login_flag_accepts_the_usual_falsy_strings(monkeypatch, raw):
    monkeypatch.setenv("DEMO_LOGIN_ENABLED", raw)
    assert Settings(_env_file=None).demo_login_enabled is False


def test_demo_login_flag_is_read_from_env_file_and_environment_wins(monkeypatch, tmp_path):
    env_file = tmp_path / ".env"
    env_file.write_text("DEMO_LOGIN_ENABLED=true\nDEMO_ORG_SLUG=my-demo\n", encoding="utf-8")
    monkeypatch.delenv("DEMO_LOGIN_ENABLED", raising=False)
    monkeypatch.delenv("DEMO_ORG_SLUG", raising=False)
    s = Settings(_env_file=env_file)
    assert s.demo_login_enabled is True and s.demo_org_slug == "my-demo"
    monkeypatch.setenv("DEMO_LOGIN_ENABLED", "false")  # реальное окружение сильнее файла
    assert Settings(_env_file=env_file).demo_login_enabled is False


REPO_ROOT = Path(__file__).resolve().parents[2]
# Всё, что владелец включает через .env на сервере, обязано быть в списке environment боевого compose:
# у backend там нет env_file, и переменная, которой в списке нет, молча теряется (регрессия «demo-login 404»)
PROD_PASSTHROUGH = {
    "DEMO_LOGIN_ENABLED": "false",
    "DEMO_ORG_SLUG": "test-sto",
    "DEMO_SESSION_HOURS": "2",
    "DEMO_LINK_TTL_MINUTES": "2",
}


@pytest.mark.parametrize("name,default", PROD_PASSTHROUGH.items())
def test_prod_compose_passes_demo_settings_from_dot_env_into_backend(name, default):
    compose = REPO_ROOT / "docker-compose.prod.yml"
    if not compose.exists():
        pytest.skip("тесты запущены вне репозитория")
    text = compose.read_text(encoding="utf-8")
    assert f"    {name}: ${{{name}:-{default}}}" in text
    # и в самом x-backend (общий для migrate и backend), а не в каком-то другом сервисе
    backend_anchor = text.split("x-backend: &backend", 1)[1].split("\nservices:", 1)[0]
    assert name in backend_anchor


def test_dev_compose_passes_demo_flag_too():
    compose = REPO_ROOT / "docker-compose.yml"
    if not compose.exists():
        pytest.skip("тесты запущены вне репозитория")
    text = compose.read_text(encoding="utf-8")
    assert "DEMO_LOGIN_ENABLED: ${DEMO_LOGIN_ENABLED:-false}" in text
    assert "DEMO_ORG_SLUG: ${DEMO_ORG_SLUG:-test-sto}" in text


def test_demo_settings_documented_in_prod_env_example():
    example = REPO_ROOT / ".env.prod.example"
    if not example.exists():
        pytest.skip("тесты запущены вне репозитория")
    text = example.read_text(encoding="utf-8")
    for name in PROD_PASSTHROUGH:
        assert name in text
