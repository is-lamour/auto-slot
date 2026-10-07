#!/usr/bin/env bash
# Бэкап PostgreSQL AutoSlot: дамп -> проверка -> только потом он считается бэкапом.
#
#   bash scripts/backup.sh [метка]      # метка попадает в имя файла, например pre-update
#
# Переменные окружения (необязательно):
#   BACKUP_DIR        куда складывать дампы            (по умолчанию /opt/autoslot-backups)
#   BACKUP_KEEP_DAYS  сколько дней хранить             (по умолчанию 14)
#   BACKUP_MIN_BYTES  дамп меньше этого — ошибка       (по умолчанию 10240)
#
# Код возврата не 0 = бэкапа НЕТ (cron пришлёт вывод на почту, если задан MAILTO; строка есть и в backup.log).
set -euo pipefail

cd "$(dirname "$0")/.."

BACKUP_DIR="${BACKUP_DIR:-/opt/autoslot-backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
MIN_BYTES="${BACKUP_MIN_BYTES:-10240}"
LABEL="${1:-}"

mkdir -p "$BACKUP_DIR"
LOG="$BACKUP_DIR/backup.log"
STAMP="$(date +%F_%H%M%S)"
FINAL="$BACKUP_DIR/autoslot-${STAMP}${LABEL:+-$LABEL}.dump"
TMP="$FINAL.partial"

say() { echo "$(date '+%F %T') $*" | tee -a "$LOG"; }
fail() {
  say "ОШИБКА: $*"
  rm -f "$TMP"
  exit 1
}
trap 'fail "бэкап прерван (строка $LINENO)"' ERR

# 1. Дамп во временный файл: оборванный дамп никогда не получит имя настоящего бэкапа
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$TMP" \
  || fail "pg_dump завершился с ошибкой (контейнер db запущен?)"

# 2. Не пустой
SIZE="$(stat -c %s "$TMP")"
[ "$SIZE" -ge "$MIN_BYTES" ] || fail "дамп подозрительно мал: $SIZE байт (минимум $MIN_BYTES)"

# 3. Читается как архив pg_dump и содержит таблицу записей
# (grep без -q: ранний выход grep оборвал бы pg_restore по SIGPIPE, а с pipefail это выглядело бы ошибкой)
docker compose exec -T db pg_restore --list < "$TMP" | grep 'TABLE DATA public bookings' > /dev/null \
  || fail "дамп не читается pg_restore или в нём нет таблицы bookings"

mv "$TMP" "$FINAL"
chmod 600 "$FINAL"

# 4. Старые дампы удаляем только после успешного нового
find "$BACKUP_DIR" -maxdepth 1 -name 'autoslot-*.dump' -mtime "+$KEEP_DAYS" -delete
find "$BACKUP_DIR" -maxdepth 1 -name 'autoslot-*.dump.partial' -mtime +1 -delete

say "OK: $FINAL ($SIZE байт)"
