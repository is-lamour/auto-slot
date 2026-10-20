"""scripts/rotate-superadmin-key.sh и функции env_set / wait_healthy из scripts/lib.sh.

docker, openssl и curl подменены заглушками: они пишут свои аргументы в файлы, docker ещё и снимок .env на каждый
`compose up`. awk настоящий, но через обёртку, которая тоже пишет аргументы — так видно, что ключ не уходит в argv.
"""

import os
import stat
import subprocess
from pathlib import Path

import pytest

from tests.bash_support import BASH

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = (ROOT / "scripts/rotate-superadmin-key.sh").as_posix()
LIB = (ROOT / "scripts/lib.sh").as_posix()

pytestmark = pytest.mark.skipif(BASH is None, reason="нужен bash (на Windows — Git Bash)")

OLD_KEY = "old-superadmin-key-" + "o" * 32
NEW_KEY = "0123456789abcdef" * 4  # что «выдаст» openssl rand -hex 32
ENV_TEXT = (
    "COMPOSE_FILE=docker-compose.prod.yml\n"
    "DOMAIN=autoslot.kz\n"
    "# SUPERADMIN_API_KEY= — комментарий не трогаем\n"
    f"SUPERADMIN_API_KEY={OLD_KEY}\n"
    "TELEGRAM_BOT_TOKEN=123:abc\n"
    "BACKUP_PASSPHRASE=p@ss/w\\rd&more\n"
)

DOCKER_STUB = r"""
echo "$*" >> "$STUB_LOG/argv"
case "$*" in
  "compose config --services") printf 'db\nmigrate\nbackend\ncaddy\n' ;;
  "compose up -d --no-deps backend")
    n=$(( $(cat "$STUB_LOG/up_count" 2>/dev/null || echo 0) + 1 ))
    echo "$n" > "$STUB_LOG/up_count"
    { echo "--- up $n"; cat "$ENV_FILE"; } >> "$STUB_LOG/up_envs"
    [ "${STUB_UP_FAIL:-0}" != 1 ] || exit 1
    ;;
  "compose ps -q backend") echo cid-backend ;;
  inspect*) echo "${STUB_HEALTH:-healthy}" ;;
  *) echo "неожиданный вызов docker $*" >&2; exit 99 ;;
esac
"""


def _stub(path: Path, body: str) -> None:
    path.write_text("#!/usr/bin/env bash\n" + body, encoding="utf-8", newline="\n")
    path.chmod(path.stat().st_mode | stat.S_IEXEC)


class Env:
    def __init__(self, tmp_path: Path, env_text: str | None = ENV_TEXT):
        self.tmp = tmp_path
        self.bin = tmp_path / "bin"
        self.log = tmp_path / "log"
        self.backups = tmp_path / "backups"
        for d in (self.bin, self.log, self.backups):
            d.mkdir()
        self.env_file = tmp_path / "app" / ".env"
        self.env_file.parent.mkdir()
        if env_text is not None:
            self.env_file.write_text(env_text, encoding="utf-8", newline="\n")
        _stub(self.bin / "docker", DOCKER_STUB)
        _stub(self.bin / "openssl", f'echo "$*" >> "$STUB_LOG/argv"\necho "{NEW_KEY}"\n')
        _stub(self.bin / "curl", 'echo "$*" >> "$STUB_LOG/argv"\n{ echo "$*"; cat; } >> "$STUB_LOG/alerts"\n')
        _stub(self.bin / "awk", 'echo "$*" >> "$STUB_LOG/argv"\nexec "$REAL_AWK" "$@"\n')

    def run(self, command: str, *args: str, extra_env: dict | None = None) -> subprocess.CompletedProcess:
        env = {
            **os.environ,
            "STUB_DIR": self.bin.as_posix(),
            "STUB_LOG": self.log.as_posix(),
            "ENV_FILE": self.env_file.as_posix(),
            "BACKUP_DIR": self.backups.as_posix(),
            "TELEGRAM_BOT_TOKEN": "123:abc",
            "ALERT_TELEGRAM_CHAT_ID": "42",
            "ROTATE_HEALTH_TIMEOUT": "0",
            **(extra_env or {}),
        }
        prelude = (
            'REAL_AWK="$(command -v awk)"; export REAL_AWK; '
            'export PATH="$(cygpath -u "$STUB_DIR" 2>/dev/null || echo "$STUB_DIR"):$PATH"; '
        )
        return subprocess.run(
            [BASH, "-c", prelude + command, "bash", *args],
            env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding="utf-8",
        )

    def rotate(self, *args: str, **kw) -> subprocess.CompletedProcess:
        return self.run(f'exec bash "{SCRIPT}" "$@"', *args, **kw)

    def read(self, name: str) -> str:
        path = self.log / name
        return path.read_text(encoding="utf-8") if path.exists() else ""

    def env_bytes(self) -> bytes:
        return self.env_file.read_bytes()

    def leftovers(self) -> list[str]:
        return sorted(p.name for p in self.env_file.parent.iterdir() if p.name != ".env")


# ───────────────────────────── успешная смена ─────────────────────────────


def test_rotates_key_and_keeps_every_other_line(tmp_path):
    e = Env(tmp_path)
    proc = e.rotate("--yes")
    assert proc.returncode == 0, proc.stderr
    assert e.env_file.read_text(encoding="utf-8") == ENV_TEXT.replace(OLD_KEY, NEW_KEY)
    assert e.leftovers() == []  # ни временного файла, ни копии прежнего .env
    if os.name != "nt":  # на NTFS права POSIX не отражаются
        assert stat.S_IMODE(e.env_file.stat().st_mode) == 0o600


def test_recreates_only_backend_with_up_not_restart(tmp_path):
    e = Env(tmp_path)
    assert e.rotate("--yes").returncode == 0
    calls = [line for line in e.read("argv").splitlines() if line.startswith("compose ")]
    assert "compose up -d --no-deps backend" in calls
    assert not any("restart" in c for c in calls)
    assert e.read("up_count").strip() == "1"
    assert f"SUPERADMIN_API_KEY={NEW_KEY}" in e.read("up_envs")  # backend пересоздан уже с новым .env


def test_key_is_shown_once_on_screen_and_nowhere_else(tmp_path):
    e = Env(tmp_path)
    proc = e.rotate("--yes")
    assert proc.returncode == 0
    assert proc.stdout.count(NEW_KEY) == 1
    log = (e.backups / "backup.log").read_text(encoding="utf-8")
    assert "ключ суперадмина сменён" in log and NEW_KEY not in log
    alerts = e.read("alerts")
    assert "ключ суперадмина сменён" in alerts and NEW_KEY not in alerts
    # Ни один дочерний процесс (docker, openssl, curl, awk) не получил ключ аргументом — его не видно в `ps`
    assert NEW_KEY not in e.read("argv")


def test_appends_key_when_line_is_missing(tmp_path):
    text = "DOMAIN=autoslot.kz\nJWT_SECRET=x\n"
    e = Env(tmp_path, env_text=text)
    assert e.rotate("--yes").returncode == 0
    assert e.env_file.read_text(encoding="utf-8") == text + f"SUPERADMIN_API_KEY={NEW_KEY}\n"


def test_backend_without_healthcheck_counts_as_ready_when_running(tmp_path):
    e = Env(tmp_path)  # dev-compose: у backend нет healthcheck, docker inspect отдаёт State.Status
    assert e.rotate("--yes", extra_env={"STUB_HEALTH": "running"}).returncode == 0


# ───────────────────────────── сбой: прежний ключ возвращается ─────────────────────────────


def test_unhealthy_backend_restores_previous_env_and_alerts(tmp_path):
    e = Env(tmp_path)
    before = e.env_bytes()
    proc = e.rotate("--yes", extra_env={"STUB_HEALTH": "unhealthy"})
    assert proc.returncode == 1
    assert e.env_bytes() == before
    assert e.leftovers() == []
    up_envs = e.read("up_envs").split("--- up ")
    assert e.read("up_count").strip() == "2"  # с новым ключом и повторно — с прежним
    assert NEW_KEY in up_envs[1] and OLD_KEY in up_envs[2] and NEW_KEY not in up_envs[2]
    assert "не удалась" in e.read("alerts") and NEW_KEY not in e.read("alerts")
    assert NEW_KEY not in proc.stdout + proc.stderr  # неприменённый ключ не показываем
    assert "Прежний ключ возвращён" in (e.backups / "backup.log").read_text(encoding="utf-8")


def test_backend_stuck_starting_times_out_and_restores(tmp_path):
    e = Env(tmp_path)
    before = e.env_bytes()
    proc = e.rotate("--yes", extra_env={"STUB_HEALTH": "starting", "ROTATE_HEALTH_TIMEOUT": "2"})
    assert proc.returncode == 1 and "не поднялся за 2 с" in proc.stdout
    assert e.env_bytes() == before


def test_failed_compose_up_restores_previous_env(tmp_path):
    e = Env(tmp_path)
    before = e.env_bytes()
    proc = e.rotate("--yes", extra_env={"STUB_UP_FAIL": "1"})
    assert proc.returncode == 1
    assert e.env_bytes() == before and e.leftovers() == []
    assert "docker compose up -d backend" in proc.stderr  # и повторный up не прошёл — подсказываем команду


# ───────────────────────────── отказ до каких-либо изменений ─────────────────────────────


def test_refuses_without_yes_when_there_is_no_terminal(tmp_path):
    e = Env(tmp_path)
    before = e.env_bytes()
    proc = e.rotate()
    assert proc.returncode == 2 and "--yes" in proc.stderr
    assert e.env_bytes() == before and e.read("up_count") == "" and e.leftovers() == []


def test_unknown_argument_is_rejected(tmp_path):
    e = Env(tmp_path)
    proc = e.rotate("--force")
    assert proc.returncode == 2 and "Использование" in proc.stderr
    assert e.read("up_count") == ""


def test_missing_env_file_is_an_error(tmp_path):
    e = Env(tmp_path, env_text=None)
    proc = e.rotate("--yes")
    assert proc.returncode == 1 and "недоступен на запись" in proc.stderr
    assert e.read("up_count") == ""


# ───────────────────────────── env_set ─────────────────────────────


def _env_set(e: Env, name: str, value: str) -> subprocess.CompletedProcess:
    # Значение — через окружение: аргументы командной строки Windows -> MSYS bash сами разбирают \ и "
    return e.run(f'set -euo pipefail; source "{LIB}"; env_set "$1" "$VALUE"', name, extra_env={"VALUE": value})


def test_env_set_keeps_special_characters_literally(tmp_path):
    e = Env(tmp_path)
    value = r"a&b/c\d\\n|$HOME'\"x"
    assert _env_set(e, "JWT_SECRET", value).returncode == 0
    assert e.env_file.read_text(encoding="utf-8").endswith(f"JWT_SECRET={value}\n")


def test_env_set_collapses_duplicates_into_first_position(tmp_path):
    e = Env(tmp_path, env_text="A=1\nKEY=old1\nB=2\nKEY=old2\nKEY_OTHER=keep\n")
    assert _env_set(e, "KEY", "new").returncode == 0
    assert e.env_file.read_text(encoding="utf-8") == "A=1\nKEY=new\nB=2\nKEY_OTHER=keep\n"
    assert e.leftovers() == []


# ───────────────────────────── документация ─────────────────────────────


def test_docs_point_to_the_script():
    for doc in ("docs/MANUAL_FOR_FOUNDER.md", "DEPLOY.md"):
        assert "scripts/rotate-superadmin-key.sh" in (ROOT / doc).read_text(encoding="utf-8"), doc
