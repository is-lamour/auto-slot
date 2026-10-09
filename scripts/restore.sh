#!/usr/bin/env bash
# Восстановление БД AutoSlot из дампа: аварийное восстановление и откат неудачного обновления.
#
#   bash scripts/restore.sh <дамп> [--yes] [--no-safety-dump]
#
#   <дамп>             autoslot-….dump (локальный) или autoslot-….dump.gpg (копия из S3, нужен BACKUP_PASSPHRASE)
#   --yes              не спрашивать подтверждение
#   --no-safety-dump   не снимать страховочный дамп текущей БД (когда она повреждена и не дампится)
#
# Дамп разворачивается в НОВУЮ базу рядом с боевой; боевая заменяется ею только после успешного восстановления
# и проверки. Сбой на любом шаге до замены оставляет текущую базу нетронутой.
# Восстановление в существующую базу (`pg_restore --clean`) здесь не используется намеренно: оно удаляет только
# объекты из дампа, таблицы более новой миграции остаются, а alembic_version откатывается — следующее
# обновление после этого падает на «already exists».
#
# Сервисы backend и caddy скрипт останавливает и НЕ запускает обратно: сначала убедитесь, что код в каталоге
# не старше дампа (см. подсказку в конце), потом `docker compose up -d --build`.
set -euo pipefail

source "$(dirname "$0")/lib.sh"

SOURCE=""
ASSUME_YES=0
SAFETY_DUMP=1
for arg in "$@"; do
  case "$arg" in
    --yes) ASSUME_YES=1 ;;
    --no-safety-dump) SAFETY_DUMP=0 ;;
    -*) echo "Неизвестный параметр: $arg" >&2; exit 2 ;;
    *) SOURCE="$arg" ;;
  esac
done
[ -n "$SOURCE" ] || { echo "Использование: bash scripts/restore.sh <дамп> [--yes] [--no-safety-dump]" >&2; exit 2; }
[[ "$SOURCE" == /* ]] || SOURCE="$CALLER_PWD/$SOURCE"
[ -f "$SOURCE" ] || { echo "Файл не найден: $SOURCE" >&2; exit 2; }

mkdir -p "$BACKUP_DIR"
DECRYPTED=""
cleanup() { [ -z "$DECRYPTED" ] || rm -f "$DECRYPTED"; }
trap cleanup EXIT

fail() {
  trap - ERR
  say "ОШИБКА восстановления: $*"
  alert "восстановление БД не выполнено: $*"
  exit 1
}
trap 'fail "прервано (строка $LINENO)"' ERR

DB_NAME="$(db_sh 'printf %s "$POSTGRES_DB"')"
NEW_DB="${DB_NAME}_restore_new"

# 1. Расшифровка (копия из S3)
DUMP="$SOURCE"
if [[ "$SOURCE" == *.gpg ]]; then
  DECRYPTED="$BACKUP_DIR/.restore-$$.dump"
  ( umask 077; gpg_decrypt "$SOURCE" "$DECRYPTED" ) || fail "не удалось расшифровать $SOURCE (верный BACKUP_PASSPHRASE?)"
  DUMP="$DECRYPTED"
fi

# 2. Дамп пригоден — проверяем до того, как что-либо останавливать
dump_is_valid "$DUMP" || fail "файл не читается pg_restore или в нём нет таблицы bookings: $SOURCE"

if [ "$ASSUME_YES" -ne 1 ]; then
  echo "База «$DB_NAME» будет ЗАМЕНЕНА содержимым дампа:"
  echo "  $SOURCE"
  echo "Записи, созданные после этого дампа, будут потеряны. Сайт на время восстановления остановится."
  read -r -p "Введите имя базы ($DB_NAME) для подтверждения: " answer
  [ "$answer" = "$DB_NAME" ] || { echo "Отменено."; trap - ERR; exit 1; }
fi

# 3. Никто не должен писать в базу и держать к ней соединения
stop_app_services

# 4. Страховочный дамп текущего состояния: откат самого восстановления
if [ "$SAFETY_DUMP" -eq 1 ]; then
  bash scripts/backup.sh pre-restore \
    || fail "страховочный дамп текущей БД не получился; если база повреждена — повторите с --no-safety-dump"
fi

# 5. Разворачиваем дамп в новую базу; боевая пока не тронута
db_sh "dropdb -U \"\$POSTGRES_USER\" --if-exists --force \"$NEW_DB\" && createdb -U \"\$POSTGRES_USER\" \"$NEW_DB\"" \
  || fail "не удалось создать временную базу $NEW_DB"
if ! db_sh_in "pg_restore -U \"\$POSTGRES_USER\" -d \"$NEW_DB\" --no-owner --exit-on-error" < "$DUMP"; then
  db_sh "dropdb -U \"\$POSTGRES_USER\" --if-exists --force \"$NEW_DB\"" || true
  fail "pg_restore завершился с ошибкой; боевая база не изменена"
fi

# 6. Проверка восстановленного до замены
query_new() { db_sh "psql -U \"\$POSTGRES_USER\" -d \"$NEW_DB\" -Atc \"$1\""; }
VERSION="$(query_new 'select version_num from alembic_version')" || VERSION=""
if [ -z "$VERSION" ]; then
  db_sh "dropdb -U \"\$POSTGRES_USER\" --if-exists --force \"$NEW_DB\"" || true
  fail "в восстановленной базе нет версии Alembic; боевая база не изменена"
fi
ORGS="$(query_new 'select count(*) from organizations')"
BOOKINGS="$(query_new 'select count(*) from bookings')"

# 7. Замена: старая база удаляется, новая получает её имя
db_sh "dropdb -U \"\$POSTGRES_USER\" --if-exists --force \"$DB_NAME\" \
  && psql -U \"\$POSTGRES_USER\" -d postgres -v ON_ERROR_STOP=1 -qc 'ALTER DATABASE \"$NEW_DB\" RENAME TO \"$DB_NAME\"'" \
  || fail "не удалось заменить базу: восстановленные данные лежат в базе $NEW_DB"

trap - ERR
say "OK: база $DB_NAME восстановлена из $(basename "$SOURCE") (Alembic $VERSION, СТО: $ORGS, записей: $BOOKINGS)"

CODE_HEAD="$(ls backend/alembic/versions 2>/dev/null | grep -E '^[0-9]{4}_' | sort | tail -n 1 | cut -c1-4)"
echo
echo "Версия схемы в базе: $VERSION. Последняя миграция в коде: ${CODE_HEAD:-?}."
if [ -n "$CODE_HEAD" ] && [[ "$VERSION" > "$CODE_HEAD" ]]; then
  echo "ВНИМАНИЕ: база НОВЕЕ кода. Сначала верните код, с которым снят дамп (git checkout <коммит>),"
  echo "иначе сервис migrate не найдёт ревизию $VERSION и backend не запустится."
else
  echo "Код не старше базы: недостающие миграции сервис migrate накатит сам."
fi
echo "Запуск: docker compose up -d --build"
