#!/usr/bin/env bash
# Обновление AutoSlot на сервере: бэкап -> новый код -> сборка и миграции.
#
#   bash scripts/update.sh
#
# Без успешного дампа обновление не начинается: миграции меняют схему, откатываться будем из него.
set -euo pipefail

cd "$(dirname "$0")/.."

PREV="$(git rev-parse --short HEAD)"

bash scripts/backup.sh pre-update

git pull --ff-only
docker compose up -d --build
docker image prune -f

echo
docker compose ps
echo
echo "Обновлено: $PREV -> $(git rev-parse --short HEAD)."
echo "Если что-то пошло не так — см. «Откат после неудачного обновления» в DEPLOY.md (прежний коммит: $PREV)."
