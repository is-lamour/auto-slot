#!/usr/bin/env bash
# Локальная проверка перед коммитом — те же шаги, что в CI (.github/workflows/ci.yml).
#
#   bash scripts/check.sh              # всё: backend + frontend + синтаксис скриптов
#   bash scripts/check.sh --backend    # только ruff + pytest
#   bash scripts/check.sh --frontend   # только typecheck + vitest + build
#
# Windows (PowerShell): .\scripts\check.ps1 с теми же флагами.
# Тестовая БД: TEST_DATABASE_URL, по умолчанию контейнер autoslot-test-pg на 127.0.0.1:15432.
# Playwright E2E сюда не входит (нужен поднятый стек): cd frontend && npm run e2e.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEFAULT_TEST_DB="postgresql+asyncpg://autoslot:autoslot@127.0.0.1:15432/autoslot_test"

RUN_BACKEND=1
RUN_FRONTEND=1
RUN_SCRIPTS=1
case "${1:-}" in
  "") ;;
  --backend) RUN_FRONTEND=0; RUN_SCRIPTS=0 ;;
  --frontend) RUN_BACKEND=0; RUN_SCRIPTS=0 ;;
  *) echo "Использование: bash scripts/check.sh [--backend|--frontend]"; exit 2 ;;
esac

step() { printf '\n▶ %s\n' "$1"; }
fail() { printf '\n✖ %s\n' "$1" >&2; exit 1; }

if [ "$RUN_BACKEND" = 1 ]; then
  cd "$ROOT/backend"
  if [ -x .venv/Scripts/python.exe ]; then
    PY=.venv/Scripts/python.exe
  elif [ -x .venv/bin/python ]; then
    PY=.venv/bin/python
  else
    fail "Нет backend/.venv. Создайте: cd backend && python -m venv .venv && <venv>/python -m pip install -r requirements-dev.txt"
  fi
  "$PY" -m ruff --version >/dev/null 2>&1 \
    || fail "ruff не установлен в backend/.venv: cd backend && $PY -m pip install $(grep '^ruff' requirements-dev.txt)"

  step "Backend: ruff check"
  "$PY" -m ruff check .

  export TEST_DATABASE_URL="${TEST_DATABASE_URL:-$DEFAULT_TEST_DB}"
  # Без этой проверки недоступная БД выглядит как сотни упавших тестов
  if ! "$PY" - <<'PY'
import os, socket, sys
from urllib.parse import urlsplit
u = urlsplit(os.environ["TEST_DATABASE_URL"])
try:
    socket.create_connection((u.hostname, u.port or 5432), timeout=3).close()
except OSError:
    sys.exit(1)
PY
  then
    fail "Тестовая БД недоступна ($TEST_DATABASE_URL). Запустите Docker и контейнер:
  docker start autoslot-test-pg
  # если контейнера ещё нет:
  docker run -d --name autoslot-test-pg -e POSTGRES_USER=autoslot -e POSTGRES_PASSWORD=autoslot -p 127.0.0.1:15432:5432 postgres:16-alpine"
  fi

  step "Backend: pytest"
  "$PY" -m pytest -q
fi

if [ "$RUN_FRONTEND" = 1 ]; then
  cd "$ROOT/frontend"
  # Портативный Node на Windows без прав администратора (см. SYSTEM_CONTEXT.md, раздел 4)
  if ! command -v npm >/dev/null 2>&1 && [ -n "${LOCALAPPDATA:-}" ] && command -v cygpath >/dev/null 2>&1; then
    for d in "$(cygpath -u "$LOCALAPPDATA")"/node-portable/node-*; do
      [ -d "$d" ] && PATH="$d:$PATH"
    done
  fi
  command -v npm >/dev/null 2>&1 || fail "Node.js / npm не найден в PATH."
  [ -d node_modules ] || fail "Нет frontend/node_modules. Выполните: cd frontend && npm ci"

  step "Frontend: typecheck"
  npm run typecheck
  step "Frontend: vitest"
  npm test
  step "Frontend: build"
  npm run build
fi

if [ "$RUN_SCRIPTS" = 1 ]; then
  cd "$ROOT"
  step "Скрипты: bash -n"
  for f in scripts/*.sh; do bash -n "$f"; done
fi

printf '\n✔ Все проверки пройдены.\n'
