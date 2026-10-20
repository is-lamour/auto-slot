#!/usr/bin/env bash
# Смена ключа суперадмина: новый SUPERADMIN_API_KEY в .env -> пересоздание backend -> проверка, что он поднялся.
#
#   bash scripts/rotate-superadmin-key.sh         # спросит подтверждение
#   bash scripts/rotate-superadmin-key.sh --yes   # без вопроса
#
# Все входы в /superadmin завершаются сразу: в cookie сессии лежит отпечаток ключа (backend/app/core/security.py).
# Новый ключ печатается один раз в этот терминал — не в backup.log и не в Telegram. В технический чат уходит только
# факт смены (кто и на каком сервере). Если backend с новым ключом не поднялся, прежний .env возвращается на место.
#
# Новое значение применяет только `docker compose up -d`: `docker compose restart` перезапустил бы контейнер
# со старым окружением. --no-deps: пересоздаётся один backend, без db и migrate. Простой — секунды, пока backend
# стартует (Caddy в это время отвечает 502, Telegram повторит доставку вебхука сам).
#
# ROTATE_HEALTH_TIMEOUT — сколько секунд ждать healthy (по умолчанию 90).
set -euo pipefail

source "$(dirname "$0")/lib.sh"

HEALTH_TIMEOUT="${ROTATE_HEALTH_TIMEOUT:-90}"
ASSUME_YES=0
case "${1:-}" in
  "") ;;
  --yes | -y) ASSUME_YES=1 ;;
  *) echo "Использование: bash scripts/rotate-superadmin-key.sh [--yes]" >&2; exit 2 ;;
esac

# Строка в backup.log, если каталог бэкапов доступен: лог эксплуатации общий для скриптов. Без каталога — только экран
note() {
  local line
  line="$(date '+%F %T') $*"
  echo "$line"
  echo "$line" >> "$LOG" 2>/dev/null || true
}

if [ ! -f "$ENV_FILE" ] || [ ! -w "$ENV_FILE" ]; then
  echo "ОШИБКА: файла $ENV_FILE нет или он недоступен на запись пользователю $(id -un)." >&2
  exit 1
fi
if ! dc config --services 2>/dev/null | grep -qx backend; then
  echo "ОШИБКА: docker compose не видит сервис backend (запуск из каталога проекта? COMPOSE_FILE в .env?)." >&2
  exit 1
fi

if [ "$ASSUME_YES" -eq 0 ]; then
  if [ ! -t 0 ]; then
    echo "Нет терминала для подтверждения: запустите с --yes." >&2
    exit 2
  fi
  read -r -p "Все входы в /superadmin завершатся, прежний ключ перестанет действовать. Продолжить? [y/N] " answer
  case "$answer" in
    y | Y | yes | д | Д | да) ;;
    *) echo "Отменено, ключ не изменён."; exit 0 ;;
  esac
fi

BACKUP="$(mktemp "$(dirname "$ENV_FILE")/.env.rotate-XXXXXX")"
chmod 600 "$BACKUP"
cp "$ENV_FILE" "$BACKUP"
CHANGED=0  # 1 — .env уже с новым ключом, а backend с ним ещё не подтвердил готовность

fail() {
  trap - ERR INT TERM
  if [ "$CHANGED" -eq 1 ]; then
    mv -f "$BACKUP" "$ENV_FILE"
    note "ОШИБКА смены ключа суперадмина: $*. Прежний ключ возвращён в $ENV_FILE"
    dc up -d --no-deps backend > /dev/null 2>&1 \
      || echo "Не удалось пересоздать backend с прежним ключом — выполните: docker compose up -d backend" >&2
    alert "смена ключа суперадмина не удалась ($*), прежний ключ восстановлен"
  else
    rm -f "$BACKUP"
    echo "ОШИБКА: $*. Ключ не изменён." >&2
  fi
  exit 1
}
trap 'fail "прервано (строка $LINENO)"' ERR
trap 'fail "прервано пользователем"' INT TERM

# Ключ живёт только в переменной: не в аргументах процессов, не в логах
NEW_KEY="$(openssl rand -hex 32)"
[ "${#NEW_KEY}" -eq 64 ] || fail "openssl не выдал ключ"

CHANGED=1
env_set SUPERADMIN_API_KEY "$NEW_KEY" || fail "не удалось записать $ENV_FILE"
dc up -d --no-deps backend || fail "docker compose up -d backend завершился с ошибкой"
wait_healthy backend "$HEALTH_TIMEOUT" \
  || fail "backend с новым ключом не поднялся за ${HEALTH_TIMEOUT} с (docker compose logs backend)"

trap - ERR INT TERM
CHANGED=0
rm -f "$BACKUP"

WHO="$(id -un)@$(hostname)"
note "OK: ключ суперадмина сменён ($WHO), все входы в /superadmin завершены"
alert "ключ суперадмина сменён ($WHO), все входы в /superadmin завершены. Если это были не вы — смените ключ ещё раз"

cat << EOF

Новый ключ суперадмина (показывается один раз, на сервере он лежит в $ENV_FILE):

    $NEW_KEY

Сохраните его в менеджере паролей и войдите заново: https://<домен>/superadmin/login
Тем, кому вы доверяете вход, передайте новый ключ лично или через менеджер паролей, не в чате.
EOF
