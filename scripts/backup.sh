#!/usr/bin/env bash
# Бэкап PostgreSQL AutoSlot: дамп -> проверка -> шифрование -> копии вне сервера -> только потом он считается бэкапом.
#
#   bash scripts/backup.sh [метка]      # метка попадает в имя файла, например pre-update
#   bash scripts/backup.sh hourly       # ежечасная копия: только на Google Drive, в hourly/
#
# Настройки — в .env или переменными окружения:
#   BACKUP_S3_REMOTE      S3 в Казахстане: <remote rclone>:<бакет>/<папка>, например autoslot-s3:autoslot-backups/db
#   BACKUP_GDRIVE_REMOTE  Google Drive: <remote rclone>:<папка>, например autoslot-gdrive:AutoSlot-backups
#   BACKUP_PASSPHRASE     пароль шифрования копий вне сервера (gpg, AES-256). Хранить ещё и ВНЕ сервера
#   BACKUP_DIR            куда складывать локальные дампы      (по умолчанию /opt/autoslot-backups)
#   BACKUP_KEEP_DAYS      сколько дней хранить локальные дампы (по умолчанию 14; часовые — 48 ч)
#   BACKUP_MIN_BYTES      дамп меньше этого — ошибка           (по умолчанию 10240)
#
# Хранилищ может быть одно или два: копия уходит в каждое заданное, сбой любого из них — ошибка.
# Локальный дамп лежит нешифрованным (права 600): им откатывают обновление. Наружу уходит только шифрованная копия.
#
# Копии раскладываются по префиксам (ротация 7/4/3): каждый день — в daily/, по воскресеньям ещё и в weekly/,
# первого числа — ещё и в monthly/.
#   S3: скрипт в хранилище ничего не удаляет — у ключа rclone нет права на удаление (append-only), старые копии
#       убирают правила lifecycle бакета (DEPLOY.md, раздел 7). Взлом сервера или ошибка в скрипте не сотрут копии в S3.
#   Google Drive: правил хранения у Drive нет, старые копии удаляет сам скрипт после успешной выгрузки — по дате
#       в имени файла: hourly/ старше 48 ч, daily/ — 8 дней, weekly/ — 29, monthly/ — 93 (удалённое ещё 30 дней лежит
#       в корзине Drive). Токен сервера может удалить и свежие копии: от взлома сервера копии на Drive НЕ защищены.
#
# Ежечасная копия (метка hourly; cron из install-cron.sh, если задан BACKUP_GDRIVE_REMOTE) уходит только на Drive,
# в hourly/; её локальные дампы живут 48 ч. Алерт о сбое часовой копии повторяется не чаще раза в 6 ч, а когда
# выгрузка снова заработала — приходит одно сообщение об этом.
#
# Код возврата не 0 = полноценного бэкапа НЕТ: строка «ОШИБКА» в backup.log и алерт в Telegram.
#
# Локальный режим: пока не задано ни одно хранилище, дамп остаётся только на сервере (с той же ротацией) — это строка
# «WARN» в backup.log и код 0. Если хранилище задано, но выгрузка не удалась, — это по-прежнему ошибка.
#
# Метки, начинающиеся с «pre-» (pre-update, pre-restore) — страховочные дампы перед операцией: им достаточно
# локального файла, сбой выгрузки для них — предупреждение, а не ошибка. Наружу они уходят только в daily/.
set -euo pipefail

source "$(dirname "$0")/lib.sh"

KEEP_DAYS="$(env_get BACKUP_KEEP_DAYS)"; KEEP_DAYS="${KEEP_DAYS:-14}"
MIN_BYTES="$(env_get BACKUP_MIN_BYTES)"; MIN_BYTES="${MIN_BYTES:-10240}"
S3_REMOTE="$(env_get BACKUP_S3_REMOTE)"; S3_REMOTE="${S3_REMOTE%/}"
GDRIVE_REMOTE="$(env_get BACKUP_GDRIVE_REMOTE)"; GDRIVE_REMOTE="${GDRIVE_REMOTE%/}"
PASSPHRASE="$(env_get BACKUP_PASSPHRASE)"
LABEL="${1:-}"

HOURLY_KEEP_HOURS=48
ALERT_MARK="$BACKUP_DIR/.hourly-alert"  # когда последний раз сообщали о сбое часовой копии (секунды эпохи)
ALERT_REPEAT_SECONDS=21600              # 6 ч

ensure_backup_dir
check_disk  # на заполненном диске pg_dump оборвётся, а «бэкап» останется обрубком
STAMP="$(date +%F_%H%M%S)"
FINAL="$BACKUP_DIR/autoslot-${STAMP}${LABEL:+-$LABEL}.dump"
TMP="$FINAL.partial"
ENCRYPTED="$FINAL.gpg"

# Алерт о сбое. Часовая копия при неустранённой причине падала бы каждый час — её алерт повторяем раз в 6 ч
notify() {
  if [ "$LABEL" != hourly ]; then
    alert "$@"
    return 0
  fi
  local now last
  now="$(date +%s)"
  last="$(cat "$ALERT_MARK" 2>/dev/null || true)"
  if [[ "$last" =~ ^[0-9]+$ ]] && [ $((now - last)) -lt "$ALERT_REPEAT_SECONDS" ]; then
    say "алерт не повторяем: о сбое часовой копии уже сообщали меньше 6 ч назад"
    return 0
  fi
  echo "$now" > "$ALERT_MARK"
  alert "$@"
}

fail() {
  trap - ERR
  say "ОШИБКА: $*"
  rm -f "$TMP" "$ENCRYPTED"
  notify "бэкап БД не выполнен: $*"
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

# 4. Копии вне сервера: шифруем и выгружаем. Дамп на том же диске не спасёт при потере VPS

join() {
  local sep="$1" out="$2"
  shift 2
  for part in "$@"; do out="$out$sep$part"; done
  echo "$out"
}

# Выгружает файл в DEST/NAME и убеждается, что он лежит в хранилище и того же размера. Ничего не удаляет.
# При сбое печатает причину (у отозванного токена Google Drive — с командой переавторизации)
upload_one() {
  local src="$1" dest="$2" name="$3" out local_size remote_size
  if ! out="$(rclone copyto "$src" "$dest/$name" 2>&1)"; then
    if rclone_token_dead "$out"; then rclone_token_hint "$dest"; else echo "rclone не смог выгрузить копию в $dest"; fi
    return 1
  fi
  local_size="$(stat -c %s "$src")"
  remote_size="$(rclone lsf --format s --files-only --include "$name" "$dest" 2>/dev/null | head -n 1)"
  [ "$remote_size" = "$local_size" ] \
    || { echo "копия в $dest не найдена или другого размера (${remote_size:-нет файла} вместо $local_size)"; return 1; }
}

# Удаляет на Google Drive копии старше срока хранения префикса — по дате в имени, считая от метки этого бэкапа.
# Вызывается только после успешной выгрузки: если копии перестали выгружаться, старые остаются. Сбой — только WARN
gdrive_rotate() {
  local prefix keep names name taken now removed=0 failed=0
  now="$(stamp_epoch "$STAMP")" || return 0
  for prefix in $1; do
    case "$prefix" in
      hourly) keep="$HOURLY_KEEP_HOURS" ;;
      daily) keep=192 ;;     # 8 дней: 7 копий + запас
      weekly) keep=696 ;;    # 29 дней: 4 копии
      monthly) keep=2232 ;;  # 93 дня: 3 копии
      *) continue ;;
    esac
    if ! names="$(rclone lsf --files-only --include 'autoslot-*.dump.gpg' "$GDRIVE_REMOTE/$prefix" 2>/dev/null)"; then
      say "WARN: не удалось получить список копий в $GDRIVE_REMOTE/$prefix — старые копии там не удалены"
      continue
    fi
    while IFS= read -r name; do
      [ -n "$name" ] || continue
      taken="$(stamp_epoch "${name#autoslot-}")" || continue
      [ $((now - taken)) -gt $((keep * 3600)) ] || continue
      if rclone deletefile "$GDRIVE_REMOTE/$prefix/$name" > /dev/null 2>&1; then
        removed=$((removed + 1))
      else
        failed=$((failed + 1))
      fi
    done <<< "$names"
  done
  [ "$removed" -eq 0 ] || say "удалено старых копий на Google Drive: $removed"
  [ "$failed" -eq 0 ] || say "WARN: не удалось удалить старых копий на Google Drive: $failed (попробуем при следующем бэкапе)"
  return 0
}

# Куда и в какие префиксы уходит эта копия
TARGETS=()
TARGET_PREFIXES=()
add_target() {
  [ -z "$1" ] || { TARGETS+=("$1"); TARGET_PREFIXES+=("$2"); }
  return 0
}
case "$LABEL" in
  hourly) add_target "$GDRIVE_REMOTE" hourly ;;  # в S3 часовых копий нет: для них нет правила lifecycle
  pre-*) add_target "$S3_REMOTE" daily; add_target "$GDRIVE_REMOTE" daily ;;  # в недельный и месячный ряд — только плановые
  *)
    GFS="$(gfs_prefixes "${STAMP:0:10}")"
    add_target "$S3_REMOTE" "$GFS"
    add_target "$GDRIVE_REMOTE" "$GFS"
    ;;
esac

OK_PARTS=()
FAIL_REMOTES=()
FAIL_REASONS=()
if [ "${#TARGETS[@]}" -gt 0 ]; then
  ENCRYPT_ERROR=""
  if [ -z "$PASSPHRASE" ]; then
    ENCRYPT_ERROR="не задан BACKUP_PASSPHRASE"
  elif ! gpg --batch --yes --quiet --no-symkey-cache --pinentry-mode loopback --passphrase-fd 3 \
      --symmetric --cipher-algo AES256 --output "$ENCRYPTED" "$FINAL" 3<<<"$PASSPHRASE"; then
    ENCRYPT_ERROR="gpg не смог зашифровать дамп"
  fi
  NAME="$(basename "$ENCRYPTED")"
  for i in "${!TARGETS[@]}"; do
    remote="${TARGETS[$i]}"
    prefixes="${TARGET_PREFIXES[$i]}"
    reason="$ENCRYPT_ERROR"
    if [ -z "$reason" ]; then
      # Отдельная выгрузка в каждый префикс, а не серверное копирование: ключу S3 хватает права на запись
      for prefix in $prefixes; do
        reason="$(upload_one "$ENCRYPTED" "$remote/$prefix" "$NAME")" && reason="" || break
      done
    fi
    if [ -z "$reason" ]; then
      OK_PARTS+=("$remote (${prefixes// /, })")
      [ "$remote" != "$GDRIVE_REMOTE" ] || gdrive_rotate "$prefixes"
    else
      FAIL_REMOTES+=("$remote")
      FAIL_REASONS+=("$reason")
    fi
  done
  rm -f "$ENCRYPTED"
fi

if [ "${#TARGETS[@]}" -eq 0 ]; then
  case "$LABEL" in
    hourly)
      say "WARN: часовой бэкап без BACKUP_GDRIVE_REMOTE — копия только на этом сервере"
      OFFSITE="только локально"
      ;;
    pre-*)
      OFFSITE="БЕЗ копии вне сервера (не задано хранилище копий)"
      ;;
    *)
      # Локальный режим: хранилище ещё не подключено. Это не сбой бэкапа, поэтому без алерта и с кодом 0;
      # о том, что копий вне сервера нет, раз в неделю напоминает restore-drill.sh
      say "WARN: не задано хранилище копий (BACKUP_S3_REMOTE, BACKUP_GDRIVE_REMOTE) — копия только на этом сервере, при его потере бэкапа не будет"
      OFFSITE="только локально"
      ;;
  esac
else
  OFFSITE=""
  [ "${#OK_PARTS[@]}" -eq 0 ] || OFFSITE="выгружен в $(join "; " "${OK_PARTS[@]}")"
  if [ "${#FAIL_REMOTES[@]}" -gt 0 ]; then
    if [ -n "$ENCRYPT_ERROR" ]; then REASON="$ENCRYPT_ERROR"; else REASON="$(join "; " "${FAIL_REASONS[@]}")"; fi
    case "$LABEL" in
      pre-*)
        OFFSITE="${OFFSITE:+$OFFSITE; }БЕЗ копии в $(join ", " "${FAIL_REMOTES[@]}") ($REASON)"
        ;;
      *)
        trap - ERR
        if [ "${#OK_PARTS[@]}" -eq 0 ]; then
          say "ОШИБКА: локальный дамп есть ($FINAL), копии вне сервера НЕТ: $REASON"
          notify "бэкап БД без копии вне сервера: $REASON"
        else
          say "ОШИБКА: локальный дамп есть ($FINAL), $OFFSITE, но в $(join ", " "${FAIL_REMOTES[@]}") копии НЕТ: $REASON"
          notify "бэкап БД: копия не выгружена: $REASON (в остальные хранилища выгружена)"
        fi
        exit 1
        ;;
    esac
  elif [ "$LABEL" = hourly ] && [ -f "$ALERT_MARK" ]; then
    rm -f "$ALERT_MARK"
    alert "часовые копии БД снова выгружаются на Google Drive"
  fi
fi

# 5. Старые локальные дампы удаляем только после успешного нового
find "$BACKUP_DIR" -maxdepth 1 -name 'autoslot-*-hourly.dump' -mmin "+$((HOURLY_KEEP_HOURS * 60))" -delete
find "$BACKUP_DIR" -maxdepth 1 -name 'autoslot-*.dump' -mtime "+$KEEP_DAYS" -delete
find "$BACKUP_DIR" -maxdepth 1 \( -name 'autoslot-*.dump.partial' -o -name 'autoslot-*.dump.gpg' \) -mtime +1 -delete

say "OK: $FINAL ($SIZE байт), $OFFSITE"
