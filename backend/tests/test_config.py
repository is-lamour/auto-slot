from app.core.config import Settings


def test_empty_telegram_token_means_disabled(monkeypatch):
    # Регрессия: пустой TELEGRAM_BOT_TOKEN= из .env.example не должен «включать» бота
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "")
    assert Settings(_env_file=None).telegram_enabled is False
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "123456:ABC")
    assert Settings(_env_file=None).telegram_enabled is True
