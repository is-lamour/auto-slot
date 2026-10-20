"""Где взять bash для тестов скриптов scripts/*.sh.

На Windows подходит только Git Bash: C:\\Windows\\System32\\bash.exe — это WSL, у него другая файловая система и PATH.
Git for Windows ставится и в Program Files, и (без прав администратора) в профиль пользователя — ищем в обоих местах
и рядом с git из PATH (...\\Git\\cmd\\git.exe -> ...\\Git\\bin\\bash.exe)."""

import os
import shutil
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
