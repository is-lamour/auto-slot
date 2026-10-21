"""scripts/backup.sh (ротация 7/4/3 по префиксам, без удаления в S3; Google Drive — ежечасные копии и ротация самим
скриптом), restore-drill.sh --from-s3 / --from-gdrive, preflight.sh (S3: ключ не должен уметь удалять; Drive: свой
client_id и доступ drive.file), install-cron.sh и gfs_prefixes из scripts/lib.sh.

Хранилища — каталог BUCKET: заглушка rclone переводит remote `s3:<путь>` в `BUCKET/<путь>`, а `gd:<путь>` (Google Drive)
в `BUCKET/gd/<путь>`. docker, gpg, df, curl и crontab тоже заглушки; date — обёртка, которая подменяет только метку
времени бэкапа (`date +%F_%H%M%S`) на STUB_STAMP, так воскресенье и 1-е число проверяются на фиксированных датах.
"""

import os
import subprocess
from datetime import datetime, timedelta
from pathlib import Path

import pytest

from tests.bash_support import BASH, STUB_PRELUDE, write_stub

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / "scripts"

pytestmark = pytest.mark.skipif(BASH is None, reason="нужен bash (на Windows — Git Bash)")

REMOTE = "s3:bk/db"
GD = "gd:AutoSlot"
GB = 1024 * 1024  # КБ в ГБ (df -Pk)

DOCKER_STUB = r"""
echo "docker $*" >> "$STUB_LOG/argv"
case "$*" in
  "info -f {{.DockerRootDir}}") echo /var/lib/docker ;;
  *pg_dump*) head -c "${STUB_DUMP_BYTES:-4096}" /dev/zero | tr '\0' 'x' ;;
  *"pg_restore --list"*) cat > /dev/null; echo "215; 0 16410 TABLE DATA public bookings autoslot" ;;
  *pg_restore*) cat > /dev/null ;;
  *alembic_version*) echo 0018 ;;
  *"count(*)"*) echo 3 ;;
  *dropdb* | *createdb*) : ;;
  *) echo "заглушка docker: $*" >&2; exit 1 ;;
esac
"""

# rclone: copyto / lsf / rcat / deletefile / delete / config file поверх каталога BUCKET.
# STUB_RCLONE_FAIL_ON — подстрока пути назначения, на которой выгрузка падает; STUB_RCLONE_SHORT=1 — выгружает обрубок;
# STUB_RCLONE_CAN_DELETE=1 — ключ S3 «умеет» удалять (иначе AccessDenied, как у append-only ключа). Токен Google Drive
# удалять умеет всегда (так устроен Drive), STUB_RCLONE_DELETE_FAIL=1 — удаление в Drive всё-таки не прошло;
# STUB_RCLONE_TOKEN_DEAD=1 — токен Drive отозван: любая команда с gd: падает с ошибкой invalid_grant, как настоящий rclone.
# `rclone config file` печатает путь STUB_RCLONE_CONF
RCLONE_STUB = r"""
echo "rclone $*" >> "$STUB_LOG/argv"
remote() { [[ "$1" == s3:* || "$1" == gd:* ]]; }
map() { case "$1" in s3:*) echo "$BUCKET/${1#s3:}" ;; gd:*) echo "$BUCKET/gd/${1#gd:}" ;; esac; }
fails() { [ -n "${STUB_RCLONE_FAIL_ON:-}" ] && [[ "$1" == *"$STUB_RCLONE_FAIL_ON"* ]]; }
cmd="$1"; shift
fmt=""; include=""; pos=()
while [ $# -gt 0 ]; do
  case "$1" in
    --format) fmt="$2"; shift 2 ;;
    --include) include="$2"; shift 2 ;;
    --max-depth | --min-age) shift 2 ;;
    --*) shift ;;
    *) pos+=("$1"); shift ;;
  esac
done
if [ "${STUB_RCLONE_TOKEN_DEAD:-0}" = 1 ]; then
  for p in "${pos[@]}"; do
    if [[ "$p" == gd:* ]]; then
      [ "$cmd" != rcat ] || cat > /dev/null
      echo "Failed to create file system for \"$p\": couldn't fetch token: invalid_grant: maybe token expired? - try refreshing with \"rclone config reconnect gd:\"" >&2
      exit 1
    fi
  done
fi
case "$cmd" in
  copyto)
    src="${pos[0]}"; dst="${pos[1]}"
    if remote "$src"; then cp "$(map "$src")" "$dst"; exit; fi
    fails "$dst" && { echo "ERROR: upload failed" >&2; exit 1; }
    mkdir -p "$(dirname "$(map "$dst")")"
    if [ "${STUB_RCLONE_SHORT:-0}" = 1 ]; then head -c 10 "$src" > "$(map "$dst")"; else cp "$src" "$(map "$dst")"; fi
    ;;
  lsf)
    dir="$(map "${pos[0]}")"
    [ -d "$dir" ] || { echo "directory not found" >&2; exit 3; }
    for f in "$dir"/* "$dir"/.[!.]*; do
      [ -f "$f" ] || continue
      n="$(basename "$f")"
      if [ -n "$include" ]; then [[ "$n" == $include ]] || continue; fi
      if [ "$fmt" = s ]; then stat -c %s "$f"; else echo "$n"; fi
    done
    ;;
  rcat)
    fails "${pos[0]}" && { cat > /dev/null; echo "ERROR: AccessDenied" >&2; exit 1; }
    mkdir -p "$(dirname "$(map "${pos[0]}")")"
    cat > "$(map "${pos[0]}")"
    ;;
  deletefile)
    if [[ "${pos[0]}" == gd:* ]]; then
      [ "${STUB_RCLONE_DELETE_FAIL:-0}" != 1 ] || { echo "ERROR: rate limit" >&2; exit 1; }
    else
      [ "${STUB_RCLONE_CAN_DELETE:-0}" = 1 ] || { echo "ERROR: AccessDenied" >&2; exit 1; }
    fi
    rm -f "$(map "${pos[0]}")"
    ;;
  delete) : ;;
  config)
    [ "${pos[0]:-}" = file ] || { echo "заглушка rclone: config ${pos[*]}" >&2; exit 99; }
    echo "Configuration file is stored at:"
    echo "$STUB_RCLONE_CONF"
    ;;
  *) echo "заглушка rclone: $cmd" >&2; exit 99 ;;
esac
"""

GPG_STUB = r"""
echo "gpg $*" >> "$STUB_LOG/argv"
cat <&3 > /dev/null 2>&1 || true
[ "${STUB_GPG_FAIL:-0}" != 1 ] || exit 2
out=""; prev=""
for a in "$@"; do [ "$prev" = "--output" ] && out="$a"; prev="$a"; done
cp "${@: -1}" "$out"
"""

DATE_STUB = r"""
if [ "$*" = "+%F_%H%M%S" ] && [ -n "${STUB_STAMP:-}" ]; then echo "$STUB_STAMP"; else exec "$REAL_DATE" "$@"; fi
"""

DF_STUB = f"""
echo "Filesystem 1024-blocks Used Available Capacity Mounted on"
echo "/dev/vda1 {50 * GB} {30 * GB} {20 * GB} 40% /"
"""

# crontab: -l печатает сохранённое (нет — код 1, как «no crontab for user»), «-» сохраняет stdin
CRONTAB_STUB = r"""
case "$1" in
  -l) [ -f "$STUB_LOG/crontab" ] || exit 1; cat "$STUB_LOG/crontab" ;;
  -) cat > "$STUB_LOG/crontab" ;;
  *) echo "заглушка crontab: $*" >&2; exit 1 ;;
esac
"""

# Настройки remote Google Drive так, как их пишет `rclone config`. Секреты — метки, которых не должно быть в выводе
GOOD_GDRIVE_CONF = """[gd]
type = drive
client_id = 1234-abc.apps.googleusercontent.com
client_secret = SECRET-XYZ
scope = drive.file
token = {"access_token":"TOKEN-ABC","refresh_token":"REFRESH-DEF"}
"""


class Box:
    """Временный «сервер»: заглушки, каталог бэкапов, бакет."""

    def __init__(self, tmp_path: Path):
        self.bin = tmp_path / "bin"
        self.log = tmp_path / "log"
        self.backups = tmp_path / "backups"
        self.bucket = tmp_path / "bucket"
        for d in (self.bin, self.log, self.backups, self.bucket):
            d.mkdir(parents=True)
        self.env_file = tmp_path / "no.env"
        self.rclone_conf = tmp_path / "rclone.conf"
        self.rclone_conf.write_text(GOOD_GDRIVE_CONF, encoding="utf-8", newline="\n")
        stubs = {"docker": DOCKER_STUB, "rclone": RCLONE_STUB, "gpg": GPG_STUB, "date": DATE_STUB, "df": DF_STUB,
                 "crontab": CRONTAB_STUB,
                 "curl": 'echo "curl $*" >> "$STUB_LOG/argv"\n{ echo "$*"; cat; } >> "$STUB_LOG/alerts"\n'}
        for name, body in stubs.items():
            write_stub(self.bin / name, body)

    @property
    def store(self) -> Path:
        """Папка BACKUP_S3_REMOTE внутри бакета."""
        return self.bucket / "bk" / "db"

    @property
    def drive(self) -> Path:
        """Папка BACKUP_GDRIVE_REMOTE (Google Drive)."""
        return self.bucket / "gd" / "AutoSlot"

    def run(self, script: str, *args: str, extra_env: dict | None = None) -> subprocess.CompletedProcess:
        env = {
            **os.environ,
            "STUB_DIR": self.bin.as_posix(),
            "STUB_LOG": self.log.as_posix(),
            "BUCKET": self.bucket.as_posix(),
            "BACKUP_DIR": self.backups.as_posix(),
            "ENV_FILE": self.env_file.as_posix(),
            "BACKUP_S3_REMOTE": REMOTE,
            "BACKUP_GDRIVE_REMOTE": "",
            "STUB_RCLONE_CONF": self.rclone_conf.as_posix(),
            "BACKUP_PASSPHRASE": "test-passphrase",
            "BACKUP_MIN_BYTES": "100",
            "TELEGRAM_BOT_TOKEN": "123:abc",
            "ALERT_TELEGRAM_CHAT_ID": "42",
            **(extra_env or {}),
        }
        return subprocess.run(
            [BASH, "-c", STUB_PRELUDE + f'exec bash "{(SCRIPTS / script).as_posix()}" "$@"', "bash", *args],
            env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding="utf-8",
        )

    def backup(self, *args: str, stamp: str = "2026-10-20_033000", **env) -> subprocess.CompletedProcess:
        return self.run("backup.sh", *args, extra_env={"STUB_STAMP": stamp, **env})

    def read(self, name: str) -> str:
        path = self.log / name
        return path.read_text(encoding="utf-8") if path.exists() else ""

    def backup_log(self) -> str:
        path = self.backups / "backup.log"
        return path.read_text(encoding="utf-8") if path.exists() else ""

    def stored(self, root: Path | None = None) -> dict[str, list[str]]:
        """{префикс: [файлы]} в папке бэкапов (по умолчанию S3); "" — корень папки (копии прежней схемы)."""
        root = root or self.store
        if not root.exists():
            return {}
        result: dict[str, list[str]] = {}
        for path in sorted(root.rglob("*")):
            if path.is_file():
                prefix = path.parent.relative_to(root).as_posix()
                result.setdefault("" if prefix == "." else prefix, []).append(path.name)
        return result

    def alert_count(self) -> int:
        """Сколько алертов ушло в Telegram (заглушка curl пишет по строке аргументов на вызов)."""
        return sum("--data-urlencode text=" in line for line in self.read("alerts").splitlines())


# ───────────────────────────── gfs_prefixes ─────────────────────────────


@pytest.mark.parametrize(
    ("day", "expected"),
    [
        ("2026-10-20", "daily"),  # вторник
        ("2026-10-25", "daily weekly"),  # воскресенье
        ("2026-10-01", "daily monthly"),  # четверг, 1-е
        ("2026-11-01", "daily weekly monthly"),  # воскресенье и 1-е
        ("2026-10-31", "daily"),  # суббота, последний день месяца
    ],
)
def test_gfs_prefixes(tmp_path, day, expected):
    box = Box(tmp_path)
    proc = subprocess.run(
        [BASH, "-c", f'set -euo pipefail; source "{(SCRIPTS / "lib.sh").as_posix()}"; gfs_prefixes "$1"', "bash", day],
        env={**os.environ, "BACKUP_DIR": box.backups.as_posix()}, capture_output=True, text=True, encoding="utf-8",
    )
    assert proc.returncode == 0, proc.stderr
    assert proc.stdout.strip() == expected


# ───────────────────────────── backup.sh: раскладка по префиксам ─────────────────────────────


@pytest.mark.parametrize(
    ("stamp", "prefixes"),
    [
        ("2026-10-20_033000", ["daily"]),
        ("2026-10-25_033000", ["daily", "weekly"]),
        ("2026-10-01_033000", ["daily", "monthly"]),
        ("2026-11-01_033000", ["daily", "monthly", "weekly"]),
    ],
)
def test_backup_uploads_copy_to_each_gfs_prefix(tmp_path, stamp, prefixes):
    box = Box(tmp_path)
    proc = box.backup(stamp=stamp)
    assert proc.returncode == 0, proc.stdout + proc.stderr
    name = f"autoslot-{stamp}.dump.gpg"
    assert box.stored() == {p: [name] for p in prefixes}
    assert (box.backups / f"autoslot-{stamp}.dump").exists()
    assert not list(box.backups.glob("*.gpg")) and not list(box.backups.glob("*.partial"))
    assert "OK: " in box.backup_log() and ", ".join(sorted(prefixes, key=["daily", "weekly", "monthly"].index)) \
        in box.backup_log()
    assert box.read("alerts") == ""


def test_backup_never_deletes_anything_in_s3(tmp_path):
    box = Box(tmp_path)
    (box.store / "daily").mkdir(parents=True)
    old = box.store / "daily" / "autoslot-2026-09-01_033000.dump.gpg"
    old.write_text("old")
    legacy = box.store / "autoslot-2026-09-02_033000.dump.gpg"
    legacy.write_text("legacy")
    # Устаревшая настройка срока хранения игнорируется: удалять в S3 скрипт больше не умеет
    for stamp in ("2026-10-25_033000", "2026-11-01_033000"):
        assert box.backup(stamp=stamp, BACKUP_S3_KEEP_DAYS="1").returncode == 0
    rclone_calls = [line for line in box.read("argv").splitlines() if line.startswith("rclone ")]
    assert rclone_calls and not any(c.split()[1] in {"delete", "deletefile", "purge", "rmdirs", "sync", "move"}
                                    for c in rclone_calls)
    assert old.exists() and legacy.exists()


def test_size_mismatch_is_an_error_with_alert(tmp_path):
    box = Box(tmp_path)
    proc = box.backup(STUB_RCLONE_SHORT="1")
    assert proc.returncode == 1
    log = box.backup_log()
    assert "ОШИБКА" in log and "другого размера" in log
    assert "без копии вне сервера" in box.read("alerts")


def test_failed_upload_to_daily_is_an_error(tmp_path):
    box = Box(tmp_path)
    proc = box.backup(STUB_RCLONE_FAIL_ON="/daily/")
    assert proc.returncode == 1
    assert "rclone не смог выгрузить копию в s3:bk/db/daily" in box.backup_log()
    assert "без копии вне сервера" in box.read("alerts")
    assert list(box.backups.glob("autoslot-*.dump"))  # локальный дамп при этом есть


def test_failed_upload_to_weekly_on_sunday_is_an_error_even_if_daily_succeeded(tmp_path):
    box = Box(tmp_path)
    proc = box.backup(stamp="2026-10-25_033000", STUB_RCLONE_FAIL_ON="/weekly/")
    assert proc.returncode == 1
    assert box.stored() == {"daily": ["autoslot-2026-10-25_033000.dump.gpg"]}
    assert "s3:bk/db/weekly" in box.read("alerts")


def test_gpg_failure_is_an_error(tmp_path):
    box = Box(tmp_path)
    proc = box.backup(STUB_GPG_FAIL="1")
    assert proc.returncode == 1 and "gpg не смог зашифровать дамп" in box.backup_log()
    assert box.stored() == {}


def test_pre_update_dump_goes_to_daily_only_even_on_sunday_first(tmp_path):
    box = Box(tmp_path)
    proc = box.backup("pre-update", stamp="2026-11-01_120000")
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert box.stored() == {"daily": ["autoslot-2026-11-01_120000-pre-update.dump.gpg"]}


def test_pre_update_upload_failure_is_only_a_warning(tmp_path):
    box = Box(tmp_path)
    proc = box.backup("pre-update", STUB_RCLONE_FAIL_ON="/daily/")
    assert proc.returncode == 0
    assert f"БЕЗ копии в {REMOTE}" in box.backup_log() and box.read("alerts") == ""


def test_local_mode_without_remote_makes_no_rclone_calls(tmp_path):
    box = Box(tmp_path)
    proc = box.backup(BACKUP_S3_REMOTE="")
    assert proc.returncode == 0
    assert "WARN: не задано хранилище копий (BACKUP_S3_REMOTE, BACKUP_GDRIVE_REMOTE)" in box.backup_log()
    assert "только локально" in box.backup_log()
    assert "rclone " not in box.read("argv") and box.read("alerts") == ""


# ───────────────────────────── backup.sh: Google Drive ─────────────────────────────


def _gd(box: Box, *args: str, s3: str = "", **env) -> subprocess.CompletedProcess:
    """backup.sh с Google Drive (S3 по умолчанию выключен)."""
    return box.backup(*args, BACKUP_GDRIVE_REMOTE=GD, BACKUP_S3_REMOTE=s3, **env)


def test_drive_only_backup_uploads_by_gfs_prefixes_and_is_not_local_mode(tmp_path):
    box = Box(tmp_path)
    proc = _gd(box, stamp="2026-10-25_033000")
    assert proc.returncode == 0, proc.stdout + proc.stderr
    name = "autoslot-2026-10-25_033000.dump.gpg"
    assert box.stored(box.drive) == {"daily": [name], "weekly": [name]}
    log = box.backup_log()
    assert f"выгружен в {GD} (daily, weekly)" in log and "WARN" not in log
    assert box.read("alerts") == ""


def test_backup_goes_to_both_s3_and_drive(tmp_path):
    box = Box(tmp_path)
    proc = _gd(box, stamp="2026-11-01_033000", s3=REMOTE)
    assert proc.returncode == 0, proc.stdout + proc.stderr
    name = "autoslot-2026-11-01_033000.dump.gpg"
    expected = {"daily": [name], "monthly": [name], "weekly": [name]}
    assert box.stored() == expected and box.stored(box.drive) == expected
    assert f"{REMOTE} (daily, weekly, monthly); {GD} (daily, weekly, monthly)" in box.backup_log()
    assert not list(box.backups.glob("*.gpg"))


def test_hourly_backup_goes_to_drive_hourly_only(tmp_path):
    box = Box(tmp_path)
    proc = _gd(box, "hourly", stamp="2026-11-01_101500", s3=REMOTE)  # воскресенье и 1-е — всё равно только hourly/
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert box.stored(box.drive) == {"hourly": ["autoslot-2026-11-01_101500-hourly.dump.gpg"]}
    assert box.stored() == {}  # в S3 часовые копии не идут: для них нет правила lifecycle
    assert (box.backups / "autoslot-2026-11-01_101500-hourly.dump").exists()
    assert f"выгружен в {GD} (hourly)" in box.backup_log()


def test_hourly_without_drive_is_local_only_without_alert(tmp_path):
    box = Box(tmp_path)
    proc = box.backup("hourly")  # S3 задан, Drive нет
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert "WARN: часовой бэкап без BACKUP_GDRIVE_REMOTE" in box.backup_log()
    assert "rclone " not in box.read("argv") and box.read("alerts") == ""


def test_pre_update_goes_to_daily_of_both_targets(tmp_path):
    box = Box(tmp_path)
    proc = _gd(box, "pre-update", stamp="2026-11-01_120000", s3=REMOTE)
    assert proc.returncode == 0, proc.stdout + proc.stderr
    name = "autoslot-2026-11-01_120000-pre-update.dump.gpg"
    assert box.stored() == {"daily": [name]} and box.stored(box.drive) == {"daily": [name]}


def test_drive_failure_is_an_error_even_if_s3_succeeded(tmp_path):
    box = Box(tmp_path)
    proc = _gd(box, s3=REMOTE, STUB_RCLONE_FAIL_ON="gd:")
    assert proc.returncode == 1
    assert box.stored() == {"daily": ["autoslot-2026-10-20_033000.dump.gpg"]}
    log = box.backup_log()
    assert "ОШИБКА" in log and f"выгружен в {REMOTE} (daily)" in log and f"rclone не смог выгрузить копию в {GD}" in log
    alerts = box.read("alerts")
    assert f"копия не выгружена: rclone не смог выгрузить копию в {GD}" in alerts and "без копии вне сервера" not in alerts
    assert list(box.backups.glob("autoslot-*.dump"))


def test_dead_drive_token_gets_a_clear_alert(tmp_path):
    box = Box(tmp_path)
    proc = _gd(box, STUB_RCLONE_TOKEN_DEAD="1")
    assert proc.returncode == 1
    alerts = box.read("alerts")
    assert "токен доступа к gd: недействителен" in alerts and "rclone config reconnect gd:" in alerts


def test_hourly_failure_alert_is_not_repeated_within_6_hours_and_recovery_is_reported(tmp_path):
    box = Box(tmp_path)
    assert _gd(box, "hourly", stamp="2026-10-21_101500", STUB_RCLONE_FAIL_ON="gd:").returncode == 1
    assert _gd(box, "hourly", stamp="2026-10-21_111500", STUB_RCLONE_FAIL_ON="gd:").returncode == 1
    assert box.alert_count() == 1
    assert "алерт не повторяем" in box.backup_log()
    assert _gd(box, "hourly", stamp="2026-10-21_121500").returncode == 0
    assert box.alert_count() == 2 and "снова выгружаются" in box.read("alerts")
    assert _gd(box, "hourly", stamp="2026-10-21_131500").returncode == 0
    assert box.alert_count() == 2  # при обычной работе — тишина


def test_hourly_dump_failure_alert_is_also_not_repeated(tmp_path):
    box = Box(tmp_path)
    for stamp in ("2026-10-21_101500", "2026-10-21_111500"):
        assert _gd(box, "hourly", stamp=stamp, STUB_DUMP_BYTES="10").returncode == 1
    assert box.alert_count() == 1 and "дамп подозрительно мал" in box.read("alerts")


def test_daily_failure_alerts_are_never_suppressed(tmp_path):
    box = Box(tmp_path)
    for stamp in ("2026-10-20_033000", "2026-10-21_033000"):
        assert _gd(box, stamp=stamp, STUB_RCLONE_FAIL_ON="gd:").returncode == 1
    assert box.alert_count() == 2


def _put_drive(box: Box, prefix: str, *names: str) -> None:
    for name in names:
        _put(box.drive / prefix / name)


def test_drive_rotation_deletes_only_expired_copies(tmp_path):
    box = Box(tmp_path)
    _put_drive(box, "daily", "autoslot-2026-10-25_033000.dump.gpg", "autoslot-2026-10-23_033000.dump.gpg",
               "autoslot-2026-10-23_120000-pre-update.dump.gpg", "notes.txt")
    _put_drive(box, "weekly", "autoslot-2026-10-04_033000.dump.gpg", "autoslot-2026-09-27_033000.dump.gpg")
    _put_drive(box, "monthly", "autoslot-2026-08-01_033000.dump.gpg", "autoslot-2026-07-01_033000.dump.gpg")
    _put_drive(box, "hourly", "autoslot-2026-10-20_101500-hourly.dump.gpg")  # обычный бэкап hourly/ не трогает
    _put(box.store / "daily" / "autoslot-2026-07-01_033000.dump.gpg")  # и в S3 ничего не удаляет
    proc = _gd(box, stamp="2026-11-01_033000", s3=REMOTE)
    assert proc.returncode == 0, proc.stdout + proc.stderr
    new = "autoslot-2026-11-01_033000.dump.gpg"
    assert box.stored(box.drive) == {
        "daily": ["autoslot-2026-10-25_033000.dump.gpg", new, "notes.txt"],  # 7 дней — остаётся, 9 — нет
        "weekly": ["autoslot-2026-10-04_033000.dump.gpg", new],  # 28 дней — остаётся, 35 — нет
        "monthly": ["autoslot-2026-08-01_033000.dump.gpg", new],  # 92 дня — остаётся, 123 — нет
        "hourly": ["autoslot-2026-10-20_101500-hourly.dump.gpg"],
    }
    assert (box.store / "daily" / "autoslot-2026-07-01_033000.dump.gpg").exists()
    deletes = [c for c in box.read("argv").splitlines() if c.startswith("rclone deletefile")]
    assert len(deletes) == 4 and all(f" {GD}/" in c for c in deletes)
    assert "удалено старых копий на Google Drive: 4" in box.backup_log()


def test_hourly_rotation_keeps_48_hours(tmp_path):
    box = Box(tmp_path)
    _put_drive(box, "hourly", "autoslot-2026-10-19_111500-hourly.dump.gpg", "autoslot-2026-10-19_091500-hourly.dump.gpg")
    _put_drive(box, "daily", "autoslot-2026-10-01_033000.dump.gpg")  # часовой бэкап daily/ не трогает
    assert _gd(box, "hourly", stamp="2026-10-21_101500").returncode == 0
    assert box.stored(box.drive) == {
        "daily": ["autoslot-2026-10-01_033000.dump.gpg"],
        "hourly": ["autoslot-2026-10-19_111500-hourly.dump.gpg", "autoslot-2026-10-21_101500-hourly.dump.gpg"],
    }


def test_drive_rotation_failure_is_only_a_warning(tmp_path):
    box = Box(tmp_path)
    _put_drive(box, "daily", "autoslot-2026-10-01_033000.dump.gpg")
    proc = _gd(box, STUB_RCLONE_DELETE_FAIL="1")
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert "WARN: не удалось удалить старых копий на Google Drive: 1" in box.backup_log()
    assert box.read("alerts") == ""


def test_hourly_local_dumps_are_kept_48_hours(tmp_path):
    box = Box(tmp_path)
    three_days_ago = (datetime.now() - timedelta(days=3)).timestamp()
    old_hourly = box.backups / "autoslot-2026-10-17_101500-hourly.dump"
    old_daily = box.backups / "autoslot-2026-10-17_033000.dump"
    for path in (old_hourly, old_daily):
        path.write_text("x")
        os.utime(path, (three_days_ago, three_days_ago))
    assert _gd(box, "hourly", stamp="2026-10-21_101500").returncode == 0
    assert not old_hourly.exists() and old_daily.exists()


# ───────────────────────────── restore-drill.sh --from-s3 ─────────────────────────────


def _stamp(hours_ago: float) -> str:
    return (datetime.now() - timedelta(hours=hours_ago)).strftime("%Y-%m-%d_%H%M%S")


def _put(path: Path) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("x" * 4096)
    return path.name


def test_drill_takes_latest_copy_from_daily(tmp_path):
    box = Box(tmp_path)
    _put(box.store / "daily" / f"autoslot-{_stamp(25)}.dump.gpg")
    latest = _put(box.store / "daily" / f"autoslot-{_stamp(1)}.dump.gpg")
    _put(box.store / f"autoslot-{_stamp(0.5)}.dump.gpg")  # корень новее, но daily/ важнее
    proc = box.run("restore-drill.sh", "--from-s3")
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert f"OK: учебное восстановление из {REMOTE}/daily/{latest}" in box.backup_log()
    assert box.read("alerts") == ""


def test_drill_falls_back_to_root_when_daily_is_missing(tmp_path):
    box = Box(tmp_path)
    legacy = _put(box.store / f"autoslot-{_stamp(2)}.dump.gpg")
    proc = box.run("restore-drill.sh", "--from-s3")
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert f"OK: учебное восстановление из {REMOTE}/{legacy}" in box.backup_log()


def test_drill_fails_with_alert_when_there_are_no_copies(tmp_path):
    box = Box(tmp_path)
    box.store.mkdir(parents=True)
    proc = box.run("restore-drill.sh", "--from-s3")
    assert proc.returncode == 1
    assert "нет ни одной копии" in box.backup_log() and "учебное восстановление не прошло" in box.read("alerts")


def test_drill_reports_stale_daily_copy(tmp_path):
    box = Box(tmp_path)
    _put(box.store / "daily" / f"autoslot-{_stamp(48)}.dump.gpg")
    proc = box.run("restore-drill.sh", "--from-s3")
    assert proc.returncode == 1 and "старше 36 ч" in box.backup_log()


# ───────────────────────────── restore-drill.sh --from-gdrive ─────────────────────────────


def _drill_gd(box: Box, **env) -> subprocess.CompletedProcess:
    return box.run("restore-drill.sh", "--from-gdrive", extra_env={"BACKUP_GDRIVE_REMOTE": GD, **env})


def test_drive_drill_takes_newest_copy_of_hourly_and_daily(tmp_path):
    box = Box(tmp_path)
    _put(box.drive / "daily" / f"autoslot-{_stamp(5)}.dump.gpg")
    newest = _put(box.drive / "hourly" / f"autoslot-{_stamp(1)}-hourly.dump.gpg")
    _put(box.drive / "hourly" / f"autoslot-{_stamp(2)}-hourly.dump.gpg")
    proc = _drill_gd(box)
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert f"OK: учебное восстановление из {GD}/hourly/{newest}" in box.backup_log()
    assert box.read("alerts") == ""


def test_drive_drill_uses_daily_when_there_are_no_hourly_copies(tmp_path):
    box = Box(tmp_path)
    daily = _put(box.drive / "daily" / f"autoslot-{_stamp(3)}.dump.gpg")
    proc = _drill_gd(box)
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert f"OK: учебное восстановление из {GD}/daily/{daily}" in box.backup_log()


def test_drive_drill_without_remote_or_copies_fails(tmp_path):
    box = Box(tmp_path)
    proc = box.run("restore-drill.sh", "--from-gdrive")
    assert proc.returncode == 1 and "не задан BACKUP_GDRIVE_REMOTE" in box.backup_log()
    box.drive.mkdir(parents=True)
    proc = _drill_gd(box)
    assert proc.returncode == 1 and f"ни в {GD}/hourly, ни в {GD}/daily нет ни одной копии" in box.backup_log()


def test_drive_drill_reports_dead_token(tmp_path):
    box = Box(tmp_path)
    _put(box.drive / "daily" / f"autoslot-{_stamp(3)}.dump.gpg")
    proc = _drill_gd(box, STUB_RCLONE_TOKEN_DEAD="1")
    assert proc.returncode == 1
    assert "rclone config reconnect gd:" in box.read("alerts")


def test_drive_drill_reports_stale_copy(tmp_path):
    box = Box(tmp_path)
    _put(box.drive / "hourly" / f"autoslot-{_stamp(40)}-hourly.dump.gpg")
    proc = _drill_gd(box)
    assert proc.returncode == 1 and "старше 36 ч" in box.backup_log()


@pytest.mark.parametrize(("s3", "gdrive", "reminded"), [("", "", True), ("", GD, False), (REMOTE, "", False)])
def test_local_drill_reminds_only_without_any_offsite_storage(tmp_path, s3, gdrive, reminded):
    box = Box(tmp_path)
    _put(box.backups / f"autoslot-{_stamp(1)}.dump")
    proc = box.run("restore-drill.sh", extra_env={"BACKUP_S3_REMOTE": s3, "BACKUP_GDRIVE_REMOTE": gdrive})
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert ("напоминание" in box.read("alerts")) is reminded


# ───────────────────────────── preflight.sh: append-only ─────────────────────────────


def _preflight(box: Box, **env) -> str:
    box.store.mkdir(parents=True, exist_ok=True)
    return box.run("preflight.sh", extra_env=env).stdout


def test_preflight_ok_when_key_cannot_delete(tmp_path):
    box = Box(tmp_path)
    out = _preflight(box)
    assert "[ OK ] ключ rclone пишет в s3:bk/db/daily, но удалить копию не может (append-only)" in out
    assert (box.store / "daily" / ".preflight-probe").exists()  # пробный файл остался, его уберёт lifecycle


def test_preflight_fails_when_key_can_delete(tmp_path):
    box = Box(tmp_path)
    out = _preflight(box, STUB_RCLONE_CAN_DELETE="1")
    assert "[FAIL] ключ rclone может УДАЛЯТЬ копии в s3:bk/db" in out


def test_preflight_fails_when_probe_cannot_be_written(tmp_path):
    box = Box(tmp_path)
    out = _preflight(box, STUB_RCLONE_FAIL_ON="/daily/")
    assert "[FAIL] не удалось записать пробный файл s3:bk/db/daily/.preflight-probe" in out


def test_preflight_warns_about_obsolete_keep_days(tmp_path):
    box = Box(tmp_path)
    assert "[WARN] BACKUP_S3_KEEP_DAYS больше не используется" in _preflight(box, BACKUP_S3_KEEP_DAYS="30")
    assert "BACKUP_S3_KEEP_DAYS" not in _preflight(Box(tmp_path / "second"))


# ───────────────────────────── preflight.sh: Google Drive ─────────────────────────────


def _preflight_gd(box: Box, conf: str = GOOD_GDRIVE_CONF, **env) -> str:
    box.rclone_conf.write_text(conf, encoding="utf-8", newline="\n")
    return box.run("preflight.sh", extra_env={"BACKUP_S3_REMOTE": "", "BACKUP_GDRIVE_REMOTE": GD, **env}).stdout


def test_preflight_drive_ok(tmp_path):
    box = Box(tmp_path)
    out = _preflight_gd(box)
    assert "[ OK ] Google Drive gd: — свой client_id, доступ drive.file" in out
    assert f"[ OK ] запись в {GD} работает" in out
    assert "[WARN] копии на Google Drive сервер может удалить" in out
    assert not (box.drive / ".preflight-probe").exists()  # пробный файл за собой убрали
    for secret in ("SECRET-XYZ", "TOKEN-ABC", "REFRESH-DEF"):
        assert secret not in out


def test_preflight_drive_fails_without_own_client_id(tmp_path):
    out = _preflight_gd(Box(tmp_path), GOOD_GDRIVE_CONF.replace("client_id = 1234-abc.apps.googleusercontent.com\n", ""))
    assert "[FAIL] у remote gd: нет своего client_id" in out


@pytest.mark.parametrize("scope_line", ["scope = drive\n", ""])
def test_preflight_drive_fails_with_full_drive_scope(tmp_path, scope_line):
    out = _preflight_gd(Box(tmp_path), GOOD_GDRIVE_CONF.replace("scope = drive.file\n", scope_line))
    assert "[FAIL] у remote gd: доступ «drive» — токен видит весь ваш Google Drive" in out


def test_preflight_drive_fails_when_remote_is_missing_or_not_drive(tmp_path):
    out = _preflight_gd(Box(tmp_path), "[other]\ntype = s3\n")
    assert "[FAIL] remote gd: не найден в настройках rclone" in out
    out = _preflight_gd(Box(tmp_path / "2"), GOOD_GDRIVE_CONF.replace("type = drive", "type = s3"))
    assert "[FAIL] remote gd: не Google Drive (type = s3)" in out


def test_preflight_drive_reports_dead_token(tmp_path):
    out = _preflight_gd(Box(tmp_path), STUB_RCLONE_TOKEN_DEAD="1")
    assert "[FAIL] токен доступа к gd: недействителен" in out and "rclone config reconnect gd:" in out


def test_preflight_fails_when_offsite_storage_has_no_passphrase(tmp_path):
    out = _preflight_gd(Box(tmp_path), BACKUP_PASSPHRASE="")
    assert "[FAIL] BACKUP_PASSPHRASE не задан — копии вне сервера не зашифровать" in out


def test_preflight_warns_when_there_is_no_offsite_storage(tmp_path):
    box = Box(tmp_path)
    out = box.run("preflight.sh", extra_env={"BACKUP_S3_REMOTE": ""}).stdout
    assert "[WARN] не задано хранилище копий (BACKUP_S3_REMOTE, BACKUP_GDRIVE_REMOTE)" in out


# ───────────────────────────── install-cron.sh ─────────────────────────────


@pytest.mark.parametrize(
    ("s3", "gdrive", "hourly", "drills"),
    [
        ("", "", False, ["30 4 * * 0 cd {root} && bash scripts/restore-drill.sh >"]),
        (REMOTE, "", False, ["30 4 * * 0 cd {root} && bash scripts/restore-drill.sh --from-s3 >"]),
        ("", GD, True, ["45 4 * * 0 cd {root} && bash scripts/restore-drill.sh --from-gdrive >"]),
        (REMOTE, GD, True, ["30 4 * * 0 cd {root} && bash scripts/restore-drill.sh --from-s3 >",
                            "45 4 * * 0 cd {root} && bash scripts/restore-drill.sh --from-gdrive >"]),
    ],
)
def test_install_cron_schedules_hourly_drive_backups_and_drills(tmp_path, s3, gdrive, hourly, drills):
    box = Box(tmp_path)
    (box.log / "crontab").write_text("0 1 * * * echo чужая строка\n", encoding="utf-8", newline="\n")
    for _ in range(2):  # повторный запуск дублей не создаёт
        proc = box.run("install-cron.sh", extra_env={"BACKUP_S3_REMOTE": s3, "BACKUP_GDRIVE_REMOTE": gdrive})
        assert proc.returncode == 0, proc.stdout + proc.stderr
    cron = box.read("crontab")
    root = proc.stdout.split("cd ", 1)[1].split(" &&", 1)[0]  # каталог проекта так, как его видит bash
    lines = cron.splitlines()
    assert lines[0] == "0 1 * * * echo чужая строка" and cron.count("# >>> autoslot backups >>>") == 1
    assert f"30 3 * * * cd {root} && bash scripts/backup.sh >" in cron
    assert (f"15 * * * * cd {root} && bash scripts/backup.sh hourly >" in cron) is hourly
    drill_lines = [line for line in lines if "restore-drill.sh" in line]
    assert len(drill_lines) == len(drills)
    for expected in drills:
        assert expected.format(root=root) in cron


# ───────────────────────────── документация и шаблон .env ─────────────────────────────


def test_obsolete_keep_days_is_gone_from_scripts_and_env_template():
    script = (SCRIPTS / "backup.sh").read_text(encoding="utf-8")
    assert "rclone delete " not in script and "rclone purge" not in script
    # Удаляет скрипт только на Google Drive (ротация); в S3 — никогда
    deletes = [line for line in script.splitlines() if "rclone deletefile" in line]
    assert deletes and all('"$GDRIVE_REMOTE/' in line for line in deletes)
    for path in (SCRIPTS / "backup.sh", ROOT / ".env.prod.example"):
        assert "BACKUP_S3_KEEP_DAYS" not in path.read_text(encoding="utf-8"), path


def test_deploy_documents_append_only_key_and_lifecycle_rules():
    text = (ROOT / "DEPLOY.md").read_text(encoding="utf-8")
    for needle in ('"db/daily/"', '"db/weekly/"', '"db/monthly/"', '"db/autoslot-"', "put-bucket-versioning",
                   "storage.uploader", "no_check_bucket=true", "s3:PutObject"):
        assert needle in text, needle
    assert "BACKUP_S3_KEEP_DAYS" not in text


def test_deploy_and_env_template_document_google_drive():
    text = (ROOT / "DEPLOY.md").read_text(encoding="utf-8")
    for needle in ("BACKUP_GDRIVE_REMOTE", "drive.file", "rclone authorize", "PUBLISH APP", "rclone config reconnect",
                   "restore-drill.sh --from-gdrive", "backup.sh hourly", "Desktop app"):
        assert needle in text, needle
    assert "BACKUP_GDRIVE_REMOTE=" in (ROOT / ".env.prod.example").read_text(encoding="utf-8")
