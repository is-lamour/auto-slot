#!/usr/bin/env bash
# Учебное восстановление: доказывает, что из бэкапа действительно можно поднять базу. Боевую БД не трогает.
#
#   bash scripts/restore-drill.sh                # последний локальный дамп
#   bash scripts/restore-drill.sh --from-s3      # последняя копия из S3 (daily/): скачать, расшифровать, развернуть
#   bash scripts/restore-drill.sh --from-gdrive  # последняя копия с Google Drive (новейшая из hourly/ и daily/)
#
# Проверяет заодно свежесть бэкапа: если последний дамп старше BACKUP_MAX_AGE_HOURS (по умолчанию 36),
# значит ежедневный бэкап перестал выполняться — это ошибка с алертом, даже если сам дамп исправен.
# Код возврата не 0 = восстановиться из бэкапа сейчас НЕЛЬЗЯ: строка в backup.log и алерт в Telegram.
# Пока не задано ни одно хранилище (BACKUP_S3_REMOTE, BACKUP_GDRIVE_REMOTE), успешная проверка локального дампа
# дополнительно шлёт напоминание: копий вне сервера нет.
set -euo pipefail

source "$(dirname "$0")/lib.sh"

FROM=""
case "${1:-}" in
  "") ;;
  --from-s3) FROM=s3 ;;
  --from-gdrive) FROM=gdrive ;;
  *) echo "Использование: bash scripts/restore-drill.sh [--from-s3 | --from-gdrive]" >&2; exit 2 ;;
esac

MAX_AGE_HOURS="$(env_get BACKUP_MAX_AGE_HOURS)"; MAX_AGE_HOURS="${MAX_AGE_HOURS:-36}"
REMOTE="$(env_get BACKUP_S3_REMOTE)"; REMOTE="${REMOTE%/}"
GDRIVE="$(env_get BACKUP_GDRIVE_REMOTE)"; GDRIVE="${GDRIVE%/}"
DRILL_DB="autoslot_restore_check"

ensure_backup_dir
WORK="$(mktemp -d "$BACKUP_DIR/.drill-XXXXXX")"
chmod 700 "$WORK"

cleanup() {
  rm -rf "$WORK"
  db_sh "dropdb -U \"\$POSTGRES_USER\" --if-exists --force \"$DRILL_DB\"" > /dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
  trap - ERR
  say "ОШИБКА учебного восстановления: $*"
  alert "учебное восстановление не прошло — восстановиться из бэкапа сейчас нельзя: $*"
  exit 1
}
trap 'fail "прервано (строка $LINENO)"' ERR

# 1. Берём последний бэкап. Имена начинаются с даты и времени, поэтому сортировка по имени = по возрасту
latest_copy() { rclone lsf --files-only --include 'autoslot-*.dump.gpg' "$1" | sort | tail -n 1; }

if [ "$FROM" = s3 ]; then
  [ -n "$REMOTE" ] || fail "не задан BACKUP_S3_REMOTE"
  # Ежедневные копии лежат в daily/ (backup.sh). Пока там пусто — сразу после перехода на префиксы — берём копию
  # прежней схемы из корня папки; их со временем уберёт lifecycle бакета. Пустой или ещё не созданный daily/ не ошибка
  DIR="$REMOTE/daily"
  NAME="$(latest_copy "$DIR" 2>/dev/null)" || NAME=""
  if [ -z "$NAME" ]; then
    DIR="$REMOTE"
    NAME="$(latest_copy "$DIR")" || fail "не удалось получить список копий в $REMOTE"
  fi
  [ -n "$NAME" ] || fail "ни в $REMOTE/daily, ни в $REMOTE нет ни одной копии autoslot-*.dump.gpg"
elif [ "$FROM" = gdrive ]; then
  [ -n "$GDRIVE" ] || fail "не задан BACKUP_GDRIVE_REMOTE"
  # Самая свежая из ежечасных (hourly/) и ежедневных (daily/) копий. Метка времени в начале имени, поэтому
  # сравнение имён = сравнение по возрасту. Папки ещё может не быть — это не ошибка, пока есть другая
  DIR=""
  NAME=""
  for prefix in hourly daily; do
    candidate="$(latest_copy "$GDRIVE/$prefix" 2>/dev/null)" || candidate=""
    if [ -n "$candidate" ] && [[ -z "$NAME" || "$candidate" > "$NAME" ]]; then
      DIR="$GDRIVE/$prefix"
      NAME="$candidate"
    fi
  done
  if [ -z "$NAME" ]; then
    # Пусто: либо копий правда нет, либо токен отозван — тогда rclone ничего и не покажет. Отличаем по ошибке
    PROBE_OUT="$(rclone lsf --max-depth 1 "$GDRIVE" 2>&1)" || true
    if rclone_token_dead "$PROBE_OUT"; then fail "$(rclone_token_hint "$GDRIVE")"; fi
    fail "ни в $GDRIVE/hourly, ни в $GDRIVE/daily нет ни одной копии autoslot-*.dump.gpg"
  fi
fi

if [ -n "$FROM" ]; then
  rclone copyto "$DIR/$NAME" "$WORK/$NAME" || fail "не удалось скачать $NAME из $DIR"
  DUMP="$WORK/${NAME%.gpg}"
  gpg_decrypt "$WORK/$NAME" "$DUMP" || fail "не удалось расшифровать $NAME (верный BACKUP_PASSPHRASE?)"
  ORIGIN="$DIR/$NAME"
else
  DUMP="$(find "$BACKUP_DIR" -maxdepth 1 -name 'autoslot-*.dump' | sort | tail -n 1)"
  [ -n "$DUMP" ] || fail "в $BACKUP_DIR нет ни одного дампа autoslot-*.dump"
  NAME="$(basename "$DUMP")"
  ORIGIN="$DUMP"
fi

# 2. Свежесть: дата и время зашиты в имя файла (autoslot-ГГГГ-ММ-ДД_ЧЧММСС…)
TAKEN="$(stamp_epoch "${NAME#autoslot-}")" || fail "не удалось определить дату бэкапа по имени $NAME"
AGE_HOURS=$(( ($(date +%s) - TAKEN) / 3600 ))
[ "$AGE_HOURS" -le "$MAX_AGE_HOURS" ] \
  || fail "последний бэкап ($NAME) старше $MAX_AGE_HOURS ч: ему $AGE_HOURS ч. Ежедневный бэкап не выполняется?"

# 3. Разворачиваем в отдельную базу
dump_is_valid "$DUMP" || fail "дамп не читается pg_restore или в нём нет таблицы bookings: $ORIGIN"
db_sh "dropdb -U \"\$POSTGRES_USER\" --if-exists --force \"$DRILL_DB\" && createdb -U \"\$POSTGRES_USER\" \"$DRILL_DB\"" \
  || fail "не удалось создать базу $DRILL_DB"
db_sh_in "pg_restore -U \"\$POSTGRES_USER\" -d \"$DRILL_DB\" --no-owner --exit-on-error" < "$DUMP" \
  || fail "pg_restore завершился с ошибкой на $ORIGIN"

# 4. Содержимое на месте
query() { db_sh "psql -U \"\$POSTGRES_USER\" -d \"$DRILL_DB\" -Atc \"$1\""; }
VERSION="$(query 'select version_num from alembic_version')" || VERSION=""
[ -n "$VERSION" ] || fail "в восстановленной базе нет версии Alembic ($ORIGIN)"
ORGS="$(query 'select count(*) from organizations')"
BOOKINGS="$(query 'select count(*) from bookings')"
USERS="$(query 'select count(*) from users')"

trap - ERR
say "OK: учебное восстановление из $ORIGIN (возраст $AGE_HOURS ч, Alembic $VERSION, СТО: $ORGS, записей: $BOOKINGS, сотрудников: $USERS)"

# Локальный режим (хранилище не настроено): дамп исправен, но лежит на одном диске с базой. Напоминаем об этом здесь,
# раз в неделю из cron, а не ежедневным алертом из backup.sh — ежедневный быстро перестали бы читать.
if [ -z "$REMOTE" ] && [ -z "$GDRIVE" ]; then
  say "WARN: копий бэкапа вне сервера нет (не заданы BACKUP_S3_REMOTE и BACKUP_GDRIVE_REMOTE) — при потере сервера база не восстановится"
  alert "напоминание: бэкапы БД лежат только на самом сервере. Настройте S3 или Google Drive (DEPLOY.md, раздел 7)"
fi
