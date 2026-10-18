#!/usr/bin/env bash
# Обновление AutoSlot на сервере: бэкап -> новый код -> сборка и миграции.
#
#   bash scripts/update.sh
#
# Без успешного дампа обновление не начинается: миграции меняют схему, откатываться будем из него.
set -euo pipefail

source "$(dirname "$0")/lib.sh"

PREV="$(git rev-parse --short HEAD)"

# Места мало — не начинаем: оборванная посреди обновления сборка хуже, чем отказ с понятной причиной
check_disk

bash scripts/backup.sh pre-update
DUMP="$(find "$BACKUP_DIR" -maxdepth 1 -name 'autoslot-*-pre-update.dump' | sort | tail -n 1)"

rollback_hint() {
  echo "Откат к состоянию до обновления (подробности — «Откат после неудачного обновления» в DEPLOY.md):"
  echo "  git checkout $PREV && bash scripts/restore.sh $DUMP && docker compose up -d --build"
}

on_error() {
  trap - ERR
  echo
  echo "ОШИБКА: обновление не завершилось (строка $1). Логи: docker compose logs migrate backend"
  rollback_hint
  alert "обновление $PREV -> $(git rev-parse --short HEAD) не завершилось, нужен разбор или откат"
  exit 1
}
trap 'on_error $LINENO' ERR

git pull --ff-only
docker compose up -d --build
docker image prune -f
# Кэш сборки Vite/pip копится слоями: чистим всё, что не использовалось неделю. Сбой чистки не отменяет обновление
docker builder prune -f --filter until=168h || echo "предупреждение: docker builder prune не выполнился"

trap - ERR
echo
docker compose ps
echo
echo "Обновлено: $PREV -> $(git rev-parse --short HEAD). Проверьте сайт (DEPLOY.md, раздел «Проверка»)."
rollback_hint
