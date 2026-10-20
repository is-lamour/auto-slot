"""scripts/backup.sh (ротация 7/4/3 по префиксам, без удаления в S3), restore-drill.sh --from-s3 (daily/ и запасной
корень), preflight.sh (пробный файл: ключ rclone не должен уметь удалять) и gfs_prefixes из scripts/lib.sh.

Хранилище S3 — каталог BUCKET: заглушка rclone переводит remote `s3:<путь>` в `BUCKET/<путь>`. docker, gpg, df и curl
тоже заглушки; date — обёртка, которая подменяет только метку времени бэкапа (`date +%F_%H%M%S`) на STUB_STAMP,
так воскресенье и 1-е число проверяются на фиксированных датах.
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

# rclone: copyto / lsf / rcat / deletefile / delete поверх каталога BUCKET.
# STUB_RCLONE_FAIL_ON — подстрока пути назначения, на которой выгрузка падает; STUB_RCLONE_SHORT=1 — выгружает обрубок;
# STUB_RCLONE_CAN_DELETE=1 — ключ «умеет» удалять (иначе AccessDenied, как у append-only ключа)
RCLONE_STUB = r"""
echo "rclone $*" >> "$STUB_LOG/argv"
remote() { [[ "$1" == s3:* ]]; }
map() { echo "$BUCKET/${1#s3:}"; }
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
    [ "${STUB_RCLONE_CAN_DELETE:-0}" = 1 ] || { echo "ERROR: AccessDenied" >&2; exit 1; }
    rm -f "$(map "${pos[0]}")"
    ;;
  delete) : ;;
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
        stubs = {"docker": DOCKER_STUB, "rclone": RCLONE_STUB, "gpg": GPG_STUB, "date": DATE_STUB, "df": DF_STUB,
                 "curl": 'echo "curl $*" >> "$STUB_LOG/argv"\n{ echo "$*"; cat; } >> "$STUB_LOG/alerts"\n'}
        for name, body in stubs.items():
            write_stub(self.bin / name, body)

    @property
    def store(self) -> Path:
        """Папка BACKUP_S3_REMOTE внутри бакета."""
        return self.bucket / "bk" / "db"

    def run(self, script: str, *args: str, extra_env: dict | None = None) -> subprocess.CompletedProcess:
        env = {
            **os.environ,
            "STUB_DIR": self.bin.as_posix(),
            "STUB_LOG": self.log.as_posix(),
            "BUCKET": self.bucket.as_posix(),
            "BACKUP_DIR": self.backups.as_posix(),
            "ENV_FILE": self.env_file.as_posix(),
            "BACKUP_S3_REMOTE": REMOTE,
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

    def stored(self) -> dict[str, list[str]]:
        """{префикс: [файлы]} в папке бэкапов бакета; "" — корень папки (копии прежней схемы)."""
        if not self.store.exists():
            return {}
        result: dict[str, list[str]] = {}
        for path in sorted(self.store.rglob("*")):
            if path.is_file():
                prefix = path.parent.relative_to(self.store).as_posix()
                result.setdefault("" if prefix == "." else prefix, []).append(path.name)
        return result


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
    assert "БЕЗ копии в S3" in box.backup_log() and box.read("alerts") == ""


def test_local_mode_without_remote_makes_no_rclone_calls(tmp_path):
    box = Box(tmp_path)
    proc = box.backup(BACKUP_S3_REMOTE="")
    assert proc.returncode == 0
    assert "WARN: BACKUP_S3_REMOTE не задан" in box.backup_log() and "только локально" in box.backup_log()
    assert "rclone " not in box.read("argv") and box.read("alerts") == ""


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


# ───────────────────────────── документация и шаблон .env ─────────────────────────────


def test_obsolete_keep_days_is_gone_from_scripts_and_env_template():
    assert "rclone delete" not in (SCRIPTS / "backup.sh").read_text(encoding="utf-8")
    for path in (SCRIPTS / "backup.sh", ROOT / ".env.prod.example"):
        assert "BACKUP_S3_KEEP_DAYS" not in path.read_text(encoding="utf-8"), path


def test_deploy_documents_append_only_key_and_lifecycle_rules():
    text = (ROOT / "DEPLOY.md").read_text(encoding="utf-8")
    for needle in ('"db/daily/"', '"db/weekly/"', '"db/monthly/"', '"db/autoslot-"', "put-bucket-versioning",
                   "storage.uploader", "no_check_bucket=true", "s3:PutObject"):
        assert needle in text, needle
    assert "BACKUP_S3_KEEP_DAYS" not in text
