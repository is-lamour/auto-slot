"""Где взять bash для тестов скриптов scripts/*.sh.

На Windows подходит только Git Bash: C:\\Windows\\System32\\bash.exe — это WSL, у него другая файловая система и PATH.
Git for Windows ставится и в Program Files, и (без прав администратора) в профиль пользователя — ищем в обоих местах
и рядом с git из PATH (...\\Git\\cmd\\git.exe -> ...\\Git\\bin\\bash.exe)."""

import os
import shutil
import stat
from pathlib import Path


def find_bash() -> str | None:
    if os.name != "nt":
        return shutil.which("bash")
    candidates = [Path(r"C:\Program Files\Git\bin\bash.exe")]
    local = os.environ.get("LOCALAPPDATA")
    if local:
        candidates.append(Path(local) / "Programs" / "Git" / "bin" / "bash.exe")
    git = shutil.which("git")
    if git:
        candidates.append(Path(git).resolve().parents[1] / "bin" / "bash.exe")
    return next((str(p) for p in candidates if p.exists()), None)


BASH = find_bash()

# Начало команды bash для тестов: настоящие awk и date запоминаются до подмены PATH (их обёртки можно положить
# в заглушки), каталог заглушек STUB_DIR встаёт первым в PATH. cygpath переводит C:/... в /c/... для Git Bash
STUB_PRELUDE = (
    'REAL_AWK="$(command -v awk)"; REAL_DATE="$(command -v date)"; export REAL_AWK REAL_DATE; '
    'export PATH="$(cygpath -u "$STUB_DIR" 2>/dev/null || echo "$STUB_DIR"):$PATH"; '
)


def write_stub(path: Path, body: str) -> None:
    """Исполняемая bash-заглушка команды (LF: с CRLF bash её не выполнит)."""
    path.write_text("#!/usr/bin/env bash\n" + body, encoding="utf-8", newline="\n")
    path.chmod(path.stat().st_mode | stat.S_IEXEC)
