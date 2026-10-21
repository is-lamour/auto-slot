#!/usr/bin/env bash
# Ставит расписание бэкапов в crontab текущего пользователя (он должен входить в группу docker).
#
#   bash scripts/install-cron.sh            # поставить или обновить
#   bash scripts/install-cron.sh --remove   # убрать
#
#   03:30 ежедневно       — scripts/backup.sh (дамп, шифрование, копии в S3 и/или на Google Drive)
#   xx:15 каждый час      — scripts/backup.sh hourly (только если задан BACKUP_GDRIVE_REMOTE: копия в hourly/ на Drive)
#   04:30 по воскресеньям — scripts/restore-drill.sh --from-s3 (скачать копию из S3 и развернуть её)
#   04:45 по воскресеньям — scripts/restore-drill.sh --from-gdrive (то же с Google Drive)
#                           Пока не задано ни одно хранилище — в 04:30 проверяется последний локальный дамп.
#                           Подключили хранилище — запустите скрипт ещё раз, строки заменятся.
#
# Повторный запуск дублей не создаёт: свой блок между метками скрипт заменяет целиком, чужие строки не трогает.
# Время — по часам сервера (`timedatectl`). О сбоях сообщают сами скрипты: backup.log и алерт в Telegram.
set -euo pipefail

source "$(dirname "$0")/lib.sh"

ROOT="$(pwd)"
BEGIN="# >>> autoslot backups >>>"
END="# <<< autoslot backups <<<"

CURRENT="$(crontab -l 2>/dev/null || true)"
# Убираем прежний блок (если был)
CLEANED="$(printf '%s\n' "$CURRENT" | sed "/^${BEGIN}\$/,/^${END}\$/d")"

if [ "${1:-}" = "--remove" ]; then
  printf '%s\n' "$CLEANED" | sed '/./,$!d' | crontab -
  echo "Расписание бэкапов AutoSlot удалено из crontab."
  exit 0
fi

ensure_backup_dir
ERRORS="$BACKUP_DIR/cron-errors.log"
S3="$(env_get BACKUP_S3_REMOTE)"
GDRIVE="$(env_get BACKUP_GDRIVE_REMOTE)"
# Учебные восстановления: из каждого хранилища; без хранилищ проверять можно только локальный дамп
DRILLS=()
[ -z "$S3" ] || DRILLS+=("30 4 * * 0|bash scripts/restore-drill.sh --from-s3")
[ -z "$GDRIVE" ] || DRILLS+=("45 4 * * 0|bash scripts/restore-drill.sh --from-gdrive")
[ "${#DRILLS[@]}" -gt 0 ] || DRILLS+=("30 4 * * 0|bash scripts/restore-drill.sh")
{
  printf '%s\n' "$CLEANED" | sed '/./,$!d'
  echo "$BEGIN"
  echo "30 3 * * * cd $ROOT && bash scripts/backup.sh >/dev/null 2>>$ERRORS"
  # Ежечасно — только на Google Drive: в S3 для часовых копий нет правила lifecycle
  [ -z "$GDRIVE" ] || echo "15 * * * * cd $ROOT && bash scripts/backup.sh hourly >/dev/null 2>>$ERRORS"
  for drill in "${DRILLS[@]}"; do
    echo "${drill%%|*} cd $ROOT && ${drill#*|} >/dev/null 2>>$ERRORS"
  done
  echo "$END"
} | crontab -

echo "Расписание установлено:"
crontab -l | sed -n "/^${BEGIN}\$/,/^${END}\$/p"
echo
if [ -z "$S3" ] && [ -z "$GDRIVE" ]; then
  echo "ВНИМАНИЕ: не задано хранилище копий (BACKUP_S3_REMOTE, BACKUP_GDRIVE_REMOTE) — бэкапы остаются только на этом"
  echo "сервере, по воскресеньям проверяется локальный дамп и приходит напоминание. Когда настроите S3 или Google Drive"
  echo "(DEPLOY.md, раздел 7), запустите этот скрипт ещё раз."
  echo
fi
CHECK="bash scripts/backup.sh"
[ -z "$GDRIVE" ] || CHECK="$CHECK && bash scripts/backup.sh hourly"
for drill in "${DRILLS[@]}"; do CHECK="$CHECK && ${drill#*|}"; done
echo "Проверьте вручную прямо сейчас: $CHECK"
