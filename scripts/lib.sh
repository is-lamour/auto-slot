#!/usr/bin/env bash
# Общие функции скриптов эксплуатации (backup / restore / restore-drill / update / preflight).
# Подключается через `source`; сам по себе ничего не делает.

# Каталог, из которого скрипт запустили: относительно него заданы пути в его аргументах
CALLER_PWD="$PWD"
cd "$(dirname "${BASH_SOURCE[0]}")/.."

ENV_FILE="${ENV_FILE:-.env}"

# Значение настройки: переменная окружения важнее строки KEY=value из .env.
# .env не подключаем через `source`: в нём могут быть значения, которые shell истолкует по-своему.
env_get() {
  local name="$1" value="${!1-}"
  if [ -n "$value" ]; then
    printf '%s' "$value"
    return 0
  fi
  [ -f "$ENV_FILE" ] || return 0
  sed -n "s/^${name}=//p" "$ENV_FILE" | tail -n 1 | tr -d '\r' \
    | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}

# Записывает NAME=VALUE в .env: все строки NAME=… заменяются одной (на месте первой), нет такой — дописывается в конец.
# Атомарно: временный файл в том же каталоге (права 600) и mv, поэтому оборванная запись не оставит полфайла.
# Значение уходит в awk через окружение, а не аргументом: аргументы процесса видны всем пользователям сервера в `ps`
# (и awk -v разбирал бы в значении обратные слэши).
env_set() {
  local name="$1" tmp
  tmp="$(mktemp "$(dirname "$ENV_FILE")/.env.tmp-XXXXXX")" || return 1
  chmod 600 "$tmp"
  if ! ENV_SET_NAME="$name" ENV_SET_VALUE="$2" awk '
      BEGIN { prefix = ENVIRON["ENV_SET_NAME"] "="; value = ENVIRON["ENV_SET_VALUE"] }
      index($0, prefix) == 1 { if (!done) { print prefix value; done = 1 } next }
      { print }
      END { if (!done) print prefix value }
    ' "$ENV_FILE" > "$tmp"; then
    rm -f "$tmp"
    return 1
  fi
  mv -f "$tmp" "$ENV_FILE"
}

BACKUP_DIR="$(env_get BACKUP_DIR)"
BACKUP_DIR="${BACKUP_DIR:-/opt/autoslot-backups}"
LOG="$BACKUP_DIR/backup.log"

dc() { docker compose "$@"; }

# Команда shell внутри контейнера db (имя БД и пользователя она берёт из его окружения).
# db_sh не читает stdin — иначе `docker compose exec` забрал бы себе ввод самого скрипта; db_sh_in читает (дамп).
db_sh() { dc exec -T db sh -c "$1" < /dev/null; }
db_sh_in() { dc exec -T db sh -c "$1"; }

# Ждёт, пока контейнер сервиса не станет здоровым: healthy по healthcheck, а без healthcheck (dev-compose) — running.
# 0 — готов; 1 — unhealthy, остановлен или не дождались за TIMEOUT секунд (starting, restarting после падения).
wait_healthy() {
  local service="$1" timeout="$2" waited=0 id state
  while :; do
    id="$(dc ps -q "$service" 2>/dev/null | head -n 1)"
    if [ -n "$id" ]; then
      state="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" \
        2>/dev/null || true)"
      case "$state" in
        healthy | running) return 0 ;;
        unhealthy | exited | dead) return 1 ;;
      esac
    fi
    [ "$waited" -lt "$timeout" ] || return 1
    sleep 2
    waited=$((waited + 2))
  done
}

say() {
  echo "$(date '+%F %T') $*" | tee -a "$LOG"
}

# Алерт в технический чат Telegram (TELEGRAM_BOT_TOKEN + ALERT_TELEGRAM_CHAT_ID). Никогда не завершает скрипт
# ошибкой: недоставленный алерт — строка в логе. Токен уходит в curl через stdin, а не аргументом:
# аргументы процесса видны всем пользователям сервера в `ps`.
alert() {
  local token chat
  token="$(env_get TELEGRAM_BOT_TOKEN)"
  chat="$(env_get ALERT_TELEGRAM_CHAT_ID)"
  if [ -z "$token" ] || [ -z "$chat" ]; then
    return 0
  fi
  printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "$token" \
    | curl -fsS -m 20 -o /dev/null -K - \
      --data-urlencode "chat_id=$chat" \
      --data-urlencode "text=🚨 AutoSlot ($(hostname)): $*" \
    || echo "$(date '+%F %T') алерт в Telegram не доставлен" >> "$LOG"
  return 0
}

# Свободное место на диске с docker-хранилищем (сборка Vite и слои образов растут быстро; без места падают и сборка,
# и pg_dump). Меньше DISK_MIN_FREE_PERCENT % (по умолчанию 10) ИЛИ DISK_MIN_FREE_GB ГБ (по умолчанию 3) — ошибка
# с понятным текстом, алерт в Telegram и выход с кодом 1. Проверяется корень docker (docker info), без него — «/».
check_disk() {
  local min_pct min_gb path total_kb avail_kb pct avail_gb
  min_pct="$(env_get DISK_MIN_FREE_PERCENT)"; min_pct="${min_pct:-10}"
  min_gb="$(env_get DISK_MIN_FREE_GB)"; min_gb="${min_gb:-3}"

  path="$(docker info -f '{{.DockerRootDir}}' 2>/dev/null || true)"
  # Корень docker обычно закрыт для не-root (df на нём упадёт): тогда мерим «/», обычно это тот же раздел
  if [ -z "$path" ] || ! df -Pk "$path" > /dev/null 2>&1; then
    path="/"
  fi
  read -r total_kb avail_kb < <(df -Pk "$path" | awk 'NR==2 {print $2, $4}')
  if [ -z "${total_kb:-}" ] || [ -z "${avail_kb:-}" ] || [ "$total_kb" -le 0 ] 2>/dev/null; then
    echo "ОШИБКА: не удалось определить свободное место на диске ($path)." >&2
    alert "не удалось проверить свободное место на диске ($path), операция остановлена" 2>/dev/null
    exit 1
  fi
  pct=$(( avail_kb * 100 / total_kb ))
  avail_gb=$(( avail_kb / 1024 / 1024 ))
  if [ "$pct" -lt "$min_pct" ] || [ "$avail_kb" -lt $(( min_gb * 1024 * 1024 )) ]; then
    local msg="мало места на диске $path: свободно $pct% (~${avail_gb} ГБ), нужно не меньше ${min_pct}% и ${min_gb} ГБ"
    {
      echo "ОШИБКА: $msg."
      echo "Операция остановлена, чтобы не оборвать сборку или дамп на полпути. Освободите место, например:"
      echo "  docker builder prune -af && docker image prune -af"
      echo "  du -xh --max-depth=2 / 2>/dev/null | sort -rh | head -n 20"
    } >&2
    echo "$(date '+%F %T') ОШИБКА: $msg" >> "$LOG" 2>/dev/null || true
    alert "$msg — операция остановлена" 2>/dev/null
    exit 1
  fi
}

# Каталог бэкапов существует и доступен на запись — иначе точная команда и выход. Под /opt обычный пользователь
# создать его не может, а звать sudo самим нельзя: в cron он спросит пароль и повиснет.
ensure_backup_dir() {
  mkdir -p "$BACKUP_DIR" 2>/dev/null || true
  if [ -d "$BACKUP_DIR" ] && [ -w "$BACKUP_DIR" ] && [ -x "$BACKUP_DIR" ]; then
    return 0
  fi
  local user group
  user="$(id -un)"
  group="$(id -gn)"
  {
    echo "ОШИБКА: каталога бэкапов $BACKUP_DIR нет или он недоступен на запись пользователю $user."
    echo "Выполните один раз и повторите запуск:"
    echo "  sudo mkdir -p $BACKUP_DIR && sudo chown $user:$group $BACKUP_DIR && sudo chmod 700 $BACKUP_DIR"
  } >&2
  alert "каталог бэкапов $BACKUP_DIR недоступен пользователю $user — бэкапы не выполняются" 2>/dev/null
  exit 1
}

# Сервисы, которые держат соединения с БД. В dev-compose части из них нет — останавливаем только существующие.
stop_app_services() {
  local service
  for service in caddy backend; do
    if dc config --services 2>/dev/null | grep -qx "$service"; then
      dc stop "$service"
    fi
  done
}

# Префиксы S3 для копии от даты ГГГГ-ММ-ДД (ротация 7/4/3): daily — всегда, weekly — в воскресенье, monthly — 1-го числа.
# Сколько копий в каждом префиксе живёт, решают правила lifecycle бакета, а не скрипты (DEPLOY.md, раздел 7)
gfs_prefixes() {
  local prefixes="daily"
  [ "$(date -d "$1" +%u)" = 7 ] && prefixes="$prefixes weekly"
  [ "${1:8:2}" = 01 ] && prefixes="$prefixes monthly"
  echo "$prefixes"
}

# Секунды эпохи по метке времени копии ГГГГ-ММ-ДД_ЧЧММСС (с неё начинается имя после «autoslot-»; хвост игнорируется)
stamp_epoch() {
  local s="$1"
  [[ "$s" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6} ]] || return 1
  date -d "${s:0:10} ${s:11:2}:${s:13:2}:${s:15:2}" +%s 2>/dev/null
}

# Ошибка rclone из-за отозванного или истёкшего токена Google Drive (OAuth). Это самый вероятный тихий сбой
# выгрузки на Drive, поэтому о нём — отдельный понятный текст (rclone_token_hint), а не «не смог выгрузить»
rclone_token_dead() {
  grep -qiE 'invalid_grant|token (has been )?expired|expired or revoked|couldn.t fetch token' <<< "$1"
}

# Что делать с недействительным токеном: remote:путь -> подсказка с командой переавторизации
rclone_token_hint() {
  local name="${1%%:*}"
  echo "токен доступа к $name: недействителен (отозван или истёк) — переавторизуйте: rclone config reconnect $name: (DEPLOY.md, раздел 7)"
}

# Расшифровка копии из S3: пароль из BACKUP_PASSPHRASE передаётся через отдельный дескриптор, не аргументом
gpg_decrypt() {
  local src="$1" dst="$2" pass
  pass="$(env_get BACKUP_PASSPHRASE)"
  [ -n "$pass" ] || { echo "не задан BACKUP_PASSPHRASE" >&2; return 1; }
  gpg --batch --yes --quiet --no-symkey-cache --pinentry-mode loopback --passphrase-fd 3 \
    --decrypt --output "$dst" "$src" 3<<<"$pass"
}

# Дамп читается pg_restore и содержит данные таблицы записей
# (grep без -q: ранний выход grep оборвал бы pg_restore по SIGPIPE, а с pipefail это выглядело бы ошибкой)
dump_is_valid() {
  dc exec -T db pg_restore --list < "$1" | grep 'TABLE DATA public bookings' > /dev/null
}
