#!/usr/bin/env bash
# Проверка сервера ПЕРЕД первым запуском (и после смены домена, хостинга или настроек бэкапа).
#
#   bash scripts/preflight.sh
#
# На сервере ничего не меняет и не запускает. В хранилище бэкапов (если задан BACKUP_S3_REMOTE) пишет пробный файл
# <папка>/daily/.preflight-probe и пробует его удалить: удаление должно быть ЗАПРЕЩЕНО (ключ append-only).
# Файл остаётся в хранилище, его уберёт правило lifecycle для daily/.
# Google Drive (если задан BACKUP_GDRIVE_REMOTE): по настройкам rclone проверяет свой client_id и доступ drive.file
# (токен и client_secret не читаются и не печатаются), пишет и сразу удаляет <папка>/.preflight-probe.
# Печатает по строке на проверку:
#   [ OK ]  — в порядке      [WARN]  — запуск возможен, но обратите внимание      [FAIL]  — запускать нельзя
# Код возврата не 0, если есть хотя бы один FAIL.
set -uo pipefail

source "$(dirname "$0")/lib.sh"

FAILS=0
WARNS=0
ok() { echo "[ OK ] $*"; }
warn() { echo "[WARN] $*"; WARNS=$((WARNS + 1)); }
bad() { echo "[FAIL] $*"; FAILS=$((FAILS + 1)); }
have() { command -v "$1" > /dev/null 2>&1; }

echo "── Программы ──"
for tool in docker git curl; do
  if have "$tool"; then ok "$tool установлен"; else bad "$tool не установлен"; fi
done
if docker compose version > /dev/null 2>&1; then ok "docker compose доступен"; else bad "нет плагина docker compose"; fi
if docker info > /dev/null 2>&1; then
  ok "docker работает без sudo"
else
  bad "docker недоступен текущему пользователю (sudo usermod -aG docker \$USER и перезайти)"
fi
for tool in gpg rclone; do
  if have "$tool"; then ok "$tool установлен"; else bad "$tool не установлен — без него нет копий бэкапа вне сервера"; fi
done

echo "── Настройки ($ENV_FILE) ──"
if [ -f "$ENV_FILE" ]; then
  MODE="$(stat -c %a "$ENV_FILE" 2>/dev/null || echo "?")"
  if [ "$MODE" = "600" ]; then ok "$ENV_FILE существует, права 600"; else warn "права $ENV_FILE: $MODE, нужно 600 (chmod 600 $ENV_FILE)"; fi
else
  bad "нет файла $ENV_FILE (cp .env.prod.example .env)"
fi
for name in DOMAIN POSTGRES_PASSWORD JWT_SECRET TELEGRAM_BOT_TOKEN TELEGRAM_WEBHOOK_SECRET; do
  if [ -n "$(env_get "$name")" ]; then ok "$name задан"; else bad "$name не задан"; fi
done
JWT="$(env_get JWT_SECRET)"
if [ -n "$JWT" ] && [ "${#JWT}" -lt 32 ]; then bad "JWT_SECRET короче 32 символов — backend не запустится"; fi
if [[ "$(env_get POSTGRES_PASSWORD)" =~ [^A-Za-z0-9] ]]; then
  bad "POSTGRES_PASSWORD содержит не только буквы и цифры — он попадает в URL подключения"
fi
SA_KEY="$(env_get SUPERADMIN_API_KEY)"
if [ -z "$SA_KEY" ]; then
  warn "SUPERADMIN_API_KEY не задан — суперадминка выключена (404)"
elif [ "${#SA_KEY}" -lt 32 ]; then
  bad "SUPERADMIN_API_KEY короче 32 символов — backend не запустится"
else
  ok "SUPERADMIN_API_KEY задан"
fi
if [ -n "$(env_get ALERT_TELEGRAM_CHAT_ID)" ]; then ok "ALERT_TELEGRAM_CHAT_ID задан"; else warn "ALERT_TELEGRAM_CHAT_ID не задан"; fi
OFFSITE_SET=0
for name in BACKUP_S3_REMOTE BACKUP_GDRIVE_REMOTE; do
  if [ -n "$(env_get "$name")" ]; then ok "$name задан"; OFFSITE_SET=1; fi
done
if [ "$OFFSITE_SET" -eq 0 ]; then
  warn "не задано хранилище копий (BACKUP_S3_REMOTE, BACKUP_GDRIVE_REMOTE) — бэкапы только на этом сервере"
fi
if [ -n "$(env_get BACKUP_PASSPHRASE)" ]; then
  ok "BACKUP_PASSPHRASE задан"
elif [ "$OFFSITE_SET" -eq 1 ]; then
  bad "BACKUP_PASSPHRASE не задан — копии вне сервера не зашифровать, backup.sh будет падать"
else
  warn "BACKUP_PASSPHRASE не задан"
fi

echo "── Сеть ──"
TOKEN="$(env_get TELEGRAM_BOT_TOKEN)"
if [ -n "$TOKEN" ]; then
  REPLY="$(printf 'url = "https://api.telegram.org/bot%s/getMe"\n' "$TOKEN" | curl -sS -m 15 -K - 2>&1)"
  case "$REPLY" in
    *'"ok":true'*) ok "api.telegram.org доступен, токен бота принят" ;;
    *'"ok":false'*) bad "api.telegram.org доступен, но токен бота отклонён (проверьте TELEGRAM_BOT_TOKEN)" ;;
    *) bad "api.telegram.org недоступен с этого сервера: бот и уведомления работать не будут ($REPLY)" ;;
  esac
else
  CODE="$(curl -sS -m 15 -o /dev/null -w '%{http_code}' https://api.telegram.org 2>/dev/null || true)"
  if [ -n "$CODE" ] && [ "$CODE" != "000" ]; then
    ok "api.telegram.org доступен (HTTP $CODE)"
  else
    bad "api.telegram.org недоступен с этого сервера: бот и уведомления работать не будут"
  fi
fi
if curl -fsS -m 15 -o /dev/null https://acme-v02.api.letsencrypt.org/directory 2>/dev/null; then
  ok "Let's Encrypt доступен (сертификат выпустится)"
else
  bad "Let's Encrypt (acme-v02.api.letsencrypt.org) недоступен — Caddy не получит сертификат"
fi

DOMAIN="$(env_get DOMAIN)"
if [ -n "$DOMAIN" ]; then
  LOCAL_IPS="$(hostname -I 2>/dev/null || true)"
  for host in "$DOMAIN" "www.$DOMAIN"; do
    IP="$(getent ahostsv4 "$host" 2>/dev/null | awk 'NR==1 {print $1}')"
    if [ -z "$IP" ]; then
      if [ "$host" = "$DOMAIN" ]; then
        bad "у $host нет A-записи — сертификат не выпустится"
      else
        warn "у $host нет A-записи — редирект с www работать не будет"
      fi
    elif echo " $LOCAL_IPS " | grep -q " $IP "; then
      ok "$host → $IP (этот сервер)"
    else
      warn "$host → $IP, а адреса этого сервера: ${LOCAL_IPS:-?}. Если сервер за NAT хостинга — это нормально, иначе исправьте A-запись"
    fi
  done
fi

if have ss; then
  for port in 80 443; do
    if ss -ltn 2>/dev/null | awk '{print $4}' | grep -qE "[:.]${port}\$"; then
      if dc ps --status running --services 2>/dev/null | grep -qx caddy; then
        ok "порт $port занят нашим Caddy"
      else
        bad "порт $port уже занят другой программой (ss -ltnp | grep :$port)"
      fi
    else
      ok "порт $port свободен"
    fi
  done
fi

echo "── Ресурсы ──"
if [ -r /proc/meminfo ]; then
  MEM_MB=$(( $(awk '/^MemTotal:/ {print $2}' /proc/meminfo) / 1024 ))
  SWAP_MB=$(( $(awk '/^SwapTotal:/ {print $2}' /proc/meminfo) / 1024 ))
  if [ $((MEM_MB + SWAP_MB)) -ge 2800 ]; then
    ok "память: ${MEM_MB} МБ + swap ${SWAP_MB} МБ"
  else
    warn "память: ${MEM_MB} МБ + swap ${SWAP_MB} МБ — сборка фронтенда может упасть, добавьте swap 2 ГБ"
  fi
fi
FREE_MB="$(df -Pm . | awk 'NR==2 {print $4}')"
if [ "${FREE_MB:-0}" -ge 5000 ]; then ok "свободно на диске: ${FREE_MB} МБ"; else warn "свободно на диске всего ${FREE_MB} МБ (нужно от 5 ГБ)"; fi

echo "── Бэкапы и алерты ──"
REMOTE="$(env_get BACKUP_S3_REMOTE)"
if [ -n "$REMOTE" ] && have rclone; then
  if rclone lsf --max-depth 1 "$REMOTE" > /dev/null 2>&1; then
    ok "хранилище $REMOTE доступно"
  else
    bad "хранилище $REMOTE недоступно (rclone config; rclone lsf $REMOTE)"
  fi
  # Append-only: ключ сервера должен уметь записать копию, но не удалить её. Иначе взлом сервера или ошибка
  # в скрипте сотрут и все копии вне его
  PROBE="$REMOTE/daily/.preflight-probe"
  if printf 'autoslot preflight %s %s\n' "$(hostname)" "$(date '+%F %T')" | rclone rcat "$PROBE" > /dev/null 2>&1; then
    if rclone deletefile "$PROBE" > /dev/null 2>&1; then
      bad "ключ rclone может УДАЛЯТЬ копии в $REMOTE: выдайте ему только запись и чтение (DEPLOY.md, раздел 7)"
    else
      ok "ключ rclone пишет в $REMOTE/daily, но удалить копию не может (append-only)"
    fi
  else
    bad "не удалось записать пробный файл $PROBE — backup.sh не сможет выгрузить копию"
  fi
fi
GDRIVE="$(env_get BACKUP_GDRIVE_REMOTE)"; GDRIVE="${GDRIVE%/}"
if [ -n "$GDRIVE" ] && have rclone; then
  GD_NAME="${GDRIVE%%:*}"
  GD_CONF="$(rclone config file 2>/dev/null | tail -n 1)"
  # Одно значение из секции [имя] файла настроек rclone. Читаем только type, scope и client_id: токен и client_secret
  # не читаются и в вывод не попадают
  gd_conf() {
    [ -r "$GD_CONF" ] || return 0
    awk -v section="[$GD_NAME]" -v key="$1" '
      { sub(/\r$/, "") }
      /^\[/ { inside = ($0 == section); next }
      inside && $0 ~ "^" key "[ \t]*=" { sub(/^[^=]*=[ \t]*/, ""); print; exit }
    ' "$GD_CONF"
  }
  GD_TYPE="$(gd_conf type)"
  if [ -z "$GD_TYPE" ]; then
    bad "remote $GD_NAME: не найден в настройках rclone (${GD_CONF:-?}) — создайте его по DEPLOY.md, раздел 7"
  elif [ "$GD_TYPE" != drive ]; then
    bad "remote $GD_NAME: не Google Drive (type = $GD_TYPE)"
  else
    GD_SCOPE="$(gd_conf scope)"
    GD_OK=1
    if [ -z "$(gd_conf client_id)" ]; then
      bad "у remote $GD_NAME: нет своего client_id — общий client ID rclone Google отключает в 2026 году, копии перестанут выгружаться (DEPLOY.md, раздел 7)"
      GD_OK=0
    fi
    if [ "$GD_SCOPE" != drive.file ]; then
      bad "у remote $GD_NAME: доступ «${GD_SCOPE:-drive}» — токен видит весь ваш Google Drive. Нужен drive.file: создайте remote заново (DEPLOY.md, раздел 7)"
      GD_OK=0
    fi
    [ "$GD_OK" -eq 0 ] || ok "Google Drive $GD_NAME: — свой client_id, доступ drive.file (видит только свои файлы)"
  fi
  # Запись: пробный файл пишем и сразу удаляем (токен Drive удалять может — так устроен Drive)
  GD_PROBE="$GDRIVE/.preflight-probe"
  if GD_OUT="$(printf 'autoslot preflight %s %s\n' "$(hostname)" "$(date '+%F %T')" | rclone rcat "$GD_PROBE" 2>&1)"; then
    rclone deletefile "$GD_PROBE" > /dev/null 2>&1 || true
    ok "запись в $GDRIVE работает (пробный файл записан и удалён)"
  elif rclone_token_dead "$GD_OUT"; then
    bad "$(rclone_token_hint "$GDRIVE")"
  else
    bad "не удалось записать пробный файл $GD_PROBE — backup.sh не сможет выгрузить копию (rclone lsf $GDRIVE)"
  fi
  warn "копии на Google Drive сервер может удалить: при взломе сервера они не защищены. Перед первой настоящей СТО — архив, недоступный серверу (DEPLOY.md, раздел 7)"
fi
if [ -n "$(env_get BACKUP_S3_KEEP_DAYS)" ]; then
  warn "BACKUP_S3_KEEP_DAYS больше не используется: срок хранения копий в S3 задают правила lifecycle бакета (DEPLOY.md, раздел 7). Уберите строку из $ENV_FILE"
fi
CHAT="$(env_get ALERT_TELEGRAM_CHAT_ID)"
if [ -n "$TOKEN" ] && [ -n "$CHAT" ]; then
  if printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "$TOKEN" \
    | curl -fsS -m 15 -o /dev/null -K - --data-urlencode "chat_id=$CHAT" \
      --data-urlencode "text=✅ AutoSlot ($(hostname)): проверка канала алертов — сообщение дошло" 2>/dev/null; then
    ok "тестовый алерт отправлен в чат $CHAT — убедитесь, что он пришёл"
  else
    bad "алерт в чат $CHAT не отправился: бот должен быть добавлен в этот чат (в личке — нажат Start)"
  fi
fi

echo
echo "Итог: FAIL — $FAILS, WARN — $WARNS."
[ "$FAILS" -eq 0 ]
