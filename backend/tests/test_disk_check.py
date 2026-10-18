"""scripts/lib.sh: check_disk останавливает операцию при нехватке места и шлёт алерт; update.sh чистит кэш сборки."""

import os
import shutil
import stat
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
GIT_BASH = Path(r"C:\Program Files\Git\bin\bash.exe")
BASH = str(GIT_BASH) if GIT_BASH.exists() else shutil.which("bash")

pytestmark = pytest.mark.skipif(BASH is None or os.name == "nt" and not GIT_BASH.exists(), reason="нужен bash")

GB = 1024 * 1024  # КБ в ГБ (df -Pk считает в КБ)


def _stub(path: Path, body: str) -> None:
    path.write_text("#!/usr/bin/env bash\n" + body)
    path.chmod(path.stat().st_mode | stat.S_IEXEC)


def run_check(tmp_path: Path, *, total_gb: float, avail_gb: float, docker_root: str = "/var/lib/docker",
              df_fails_for_docker_root: bool = False, extra_env: dict | None = None):
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    total, avail = int(total_gb * GB), int(avail_gb * GB)
    _stub(bin_dir / "docker", f'echo "{docker_root}"\n')
    fail_clause = f'[ "$2" = "{docker_root}" ] && exit 1\n' if df_fails_for_docker_root else ""
    _stub(
        bin_dir / "df",
        f'echo "$2" >> "{tmp_path}/df_paths"\n{fail_clause}'
        f'echo "Filesystem 1024-blocks Used Available Capacity Mounted on"\n'
        f'echo "/dev/vda1 {total} {total - avail} {avail} 0% /"\n',
    )
    _stub(bin_dir / "curl", f'echo "$@" >> "{tmp_path}/curl_args"\ncat > /dev/null\n')
    env = {
        **os.environ,
        "STUB_DIR": bin_dir.as_posix(),
        "TELEGRAM_BOT_TOKEN": "123:abc",
        "ALERT_TELEGRAM_CHAT_ID": "42",
        "BACKUP_DIR": (tmp_path / "backups").as_posix(),
        "ENV_FILE": (tmp_path / "no.env").as_posix(),
        **(extra_env or {}),
    }
    (tmp_path / "backups").mkdir()
    proc = subprocess.run(
        [BASH, "-c", f'export PATH="$(cygpath -u "$STUB_DIR" 2>/dev/null || echo "$STUB_DIR"):$PATH"; '
            f'set -euo pipefail; source "{(ROOT / "scripts/lib.sh").as_posix()}"; check_disk; echo PASSED'],
        env=env, capture_output=True, text=True, encoding="utf-8",
    )
    alerts = (tmp_path / "curl_args").read_text(encoding="utf-8") if (tmp_path / "curl_args").exists() else ""
    return proc, alerts


def test_enough_space_passes_without_alert(tmp_path):
    proc, alerts = run_check(tmp_path, total_gb=50, avail_gb=20)
    assert proc.returncode == 0 and "PASSED" in proc.stdout and alerts == ""


def test_less_than_ten_percent_free_aborts_with_message_and_alert(tmp_path):
    proc, alerts = run_check(tmp_path, total_gb=200, avail_gb=15)  # 7%: ГБ достаточно, процентов нет
    assert proc.returncode == 1 and "PASSED" not in proc.stdout
    assert "ОШИБКА" in proc.stderr and "мало места" in proc.stderr and "7%" in proc.stderr
    assert "мало места" in alerts


def test_less_than_three_gb_free_aborts_even_if_percent_is_fine(tmp_path):
    proc, alerts = run_check(tmp_path, total_gb=10, avail_gb=2.5)  # 25%, но 2,5 ГБ
    assert proc.returncode == 1 and "мало места" in proc.stderr and "мало места" in alerts


def test_boundary_exactly_ten_percent_and_three_gb_passes(tmp_path):
    proc, _ = run_check(tmp_path, total_gb=30, avail_gb=3)  # ровно 10% и 3 ГБ
    assert proc.returncode == 0 and "PASSED" in proc.stdout


def test_falls_back_to_root_when_docker_root_is_not_readable(tmp_path):
    proc, _ = run_check(tmp_path, total_gb=50, avail_gb=20, df_fails_for_docker_root=True)
    assert proc.returncode == 0
    assert (tmp_path / "df_paths").read_text(encoding="utf-8").split() == ["/var/lib/docker", "/"]  # проба docker-корня не прошла, измерили «/»


def test_checks_docker_root_when_readable(tmp_path):
    run_check(tmp_path, total_gb=50, avail_gb=20)
    assert "/var/lib/docker" in (tmp_path / "df_paths").read_text(encoding="utf-8")


def test_thresholds_are_configurable(tmp_path):
    proc, _ = run_check(tmp_path, total_gb=50, avail_gb=20, extra_env={"DISK_MIN_FREE_GB": "30"})
    assert proc.returncode == 1 and "30 ГБ" in proc.stderr


def test_update_runs_check_before_backup_and_prunes_build_cache():
    text = (ROOT / "scripts/update.sh").read_text(encoding="utf-8")
    assert text.index("check_disk") < text.index("bash scripts/backup.sh pre-update")
    assert text.index("docker compose up -d --build") < text.index("docker builder prune -f --filter until=168h")
    assert "check_disk" in (ROOT / "scripts/backup.sh").read_text(encoding="utf-8")
