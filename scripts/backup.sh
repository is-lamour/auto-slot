#!/usr/bin/env bash
# Бэкап PostgreSQL AutoSlot: дамп -> проверка -> шифрование -> копия в S3 -> только потом он считается бэкапом.
#
#   bash scripts/backup.sh [метка]      # метка попадает в имя файла, например pre-update
#
# Настройки — в .env или переменными окружения:
#   BACKUP_S3_REMOTE     куда выгружать: <remote rclone>:<бакет>/<папка>, например autoslot-s3:autoslot-backups/db
#   BACKUP_PASSPHRASE    пароль шифрования копии для S3 (gpg, AES-256). Хранить ещё и ВНЕ сервера
#   BACKUP_DIR           куда складывать локальные дампы      (по умолчанию /opt/autoslot-backups)
#   BACKUP_KEEP_DAYS     сколько дней хранить локальные дампы (по умолчанию 14)
#   BACKUP_MIN_BYTES     дамп меньше этого — ошибка           (по умолчанию 10240)
#
# Локальный дамп лежит нешифрованным (права 600): им откатывают обновление. В S3 уходит только шифрованная копия.
#
# Копии в S3 раскладываются по префиксам (ротация 7/4/3): каждый день — в daily/, по воскресеньям ещё и в weekly/,
# первого числа — ещё и в monthly/. Скрипт в хранилище ничего не удаляет: у ключа rclone нет права на удаление
# (append-only), а старые копии убирают правила lifecycle бакета (DEPLOY.md, раздел 7). Взлом сервера или ошибка
# в скрипте не сотрут копии вне его.
#
# Код возврата не 0 = полноценного бэкапа НЕТ: строка «ОШИБКА» в backup.log и алерт в Telegram.
#
# Локальный режим: пока BACKUP_S3_REMOTE пуст, дамп остаётся только на сервере (с той же ротацией) — это строка
# «WARN» в backup.log и код 0. Если хранилище задано, но выгрузка не удалась, — это по-прежнему ошибка.
#
# Метки, начинающиеся с «pre-» (pre-update, pre-restore) — страховочные дампы перед операцией: им достаточно
# локального файла, сбой выгрузки в S3 для них — предупреждение, а не ошибка.
set -euo pipefail

source "$(dirname "$0")/lib.sh"

KEEP_DAYS="$(env_get BACKUP_KEEP_DAYS)"; KEEP_DAYS="${KEEP_DAYS:-14}"
MIN_BYTES="$(env_get BACKUP_MIN_BYTES)"; MIN_BYTES="${MIN_BYTES:-10240}"
REMOTE="$(env_get BACKUP_S3_REMOTE)"; REMOTE="${REMOTE%/}"
PASSPHRASE="$(env_get BACKUP_PASSPHRASE)"
LABEL="${1:-}"

ensure_backup_dir
check_disk  # на заполненном диске pg_dump оборвётся, а «бэкап» останется обрубком
STAMP="$(date +%F_%H%M%S)"
FINAL="$BACKUP_DIR/autoslot-${STAMP}${LABEL:+-$LABEL}.dump"
TMP="$FINAL.partial"
ENCRYPTED="$FINAL.gpg"

fail() {
  trap - ERR
  say "ОШИБКА: $*"
  rm -f "$TMP" "$ENCRYPTED"
  alert "бэкап БД не выполнен: $*"
  exit 1
}
trap 'fail "бэкап прерван (строка $LINENO)"' ERR

# 1. Дамп во временный файл: оборванный дамп никогда не получит имя настоящего бэкапа
dc exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' < /dev/null > "$TMP" \
  || fail "pg_dump завершился с ошибкой (контейнер db запущен?)"

# 2. Не пустой
SIZE="$(stat -c %s "$TMP")"
[ "$SIZE" -ge "$MIN_BYTES" ] || fail "дамп подозрительно мал: $SIZE байт (минимум $MIN_BYTES)"

# 3. Читается как архив pg_dump и содержит таблицу записей
dump_is_valid "$TMP" || fail "дамп не читается pg_restore или в нём нет таблицы bookings"

mv "$TMP" "$FINAL"
chmod 600 "$FINAL"

# 4. Копия вне сервера: шифруем и выгружаем в S3. Дамп на том же диске не спасёт при потере VPS

# Выгружает файл в DEST/NAME и убеждается, что он лежит в хранилище и того же размера. Ничего не удаляет
upload_one() {
  local src="$1" dest="$2" name="$3" local_size remote_size
  rclone copyto "$src" "$dest/$name" || { echo "rclone не смог выгрузить копию в $dest"; return 1; }
  local_size="$(stat -c %s "$src")"
  remote_size="$(rclone lsf --format s --files-only --include "$name" "$dest" | head -n 1)"
  [ "$remote_size" = "$local_size" ] \
    || { echo "копия в $dest не найдена или другого размера (${remote_size:-нет файла} вместо $local_size)"; return 1; }
}

upload() {
  [ -n "$REMOTE" ] || { echo "не задан BACKUP_S3_REMOTE"; return 1; }
  [ -n "$PASSPHRASE" ] || { echo "не задан BACKUP_PASSPHRASE"; return 1; }
  local name prefix prefixes
  name="$(basename "$ENCRYPTED")"
  gpg --batch --yes --quiet --no-symkey-cache --pinentry-mode loopback --passphrase-fd 3 \
    --symmetric --cipher-algo AES256 --output "$ENCRYPTED" "$FINAL" 3<<<"$PASSPHRASE" \
    || { echo "gpg не смог зашифровать дамп"; return 1; }
  # Страховочным дампам (pre-*) хватает daily/: в недельный и месячный ряд идут только плановые
  prefixes="daily"
  [[ "$LABEL" == pre-* ]] || prefixes="$(gfs_prefixes "${STAMP:0:10}")"
  # Отдельная выгрузка в каждый префикс, а не серверное копирование: ключу хватает права на запись
  for prefix in $prefixes; do
    upload_one "$ENCRYPTED" "$REMOTE/$prefix" "$name" || return 1
  done
  rm -f "$ENCRYPTED"
  echo "$prefixes"
}

if [ -z "$REMOTE" ] && [[ "$LABEL" != pre-* ]]; then
  # Локальный режим: хранилище ещё не подключено. Это не сбой бэкапа, поэтому без алерта и с кодом 0;
  # о том, что копий вне сервера нет, раз в неделю напоминает restore-drill.sh
  say "WARN: BACKUP_S3_REMOTE не задан — копия только на этом сервере, при его потере бэкапа не будет"
  OFFSITE="только локально"
elif REASON="$(upload 2>&1)"; then
  # Последняя строка вывода upload — префиксы, куда легла копия
  OFFSITE="выгружен в $REMOTE ($(echo "$REASON" | tail -n 1 | sed 's/ /, /g'))"
else
  rm -f "$ENCRYPTED"
  REASON="$(echo "$REASON" | tail -n 1)"
  case "$LABEL" in
    pre-*)
      OFFSITE="БЕЗ копии в S3 ($REASON)"
      ;;
    *)
      trap - ERR
      say "ОШИБКА: локальный дамп есть ($FINAL), копии вне сервера НЕТ: $REASON"
      alert "бэкап БД без копии вне сервера: $REASON"
      exit 1
      ;;
  esac
fi

# 5. Старые локальные дампы удаляем только после успешного нового
find "$BACKUP_DIR" -maxdepth 1 -name 'autoslot-*.dump' -mtime "+$KEEP_DAYS" -delete
find "$BACKUP_DIR" -maxdepth 1 \( -name 'autoslot-*.dump.partial' -o -name 'autoslot-*.dump.gpg' \) -mtime +1 -delete

say "OK: $FINAL ($SIZE байт), $OFFSITE"
