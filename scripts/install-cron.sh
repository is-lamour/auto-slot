#!/usr/bin/env bash
# Ставит расписание бэкапов в crontab текущего пользователя (он должен входить в группу docker).
#
#   bash scripts/install-cron.sh            # поставить или обновить
#   bash scripts/install-cron.sh --remove   # убрать
#
#   03:30 ежедневно      — scripts/backup.sh (дамп, шифрование, копия в S3)
#   04:30 по воскресеньям — scripts/restore-drill.sh --from-s3 (скачать копию из S3 и развернуть её)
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

mkdir -p "$BACKUP_DIR"
ERRORS="$BACKUP_DIR/cron-errors.log"
{
  printf '%s\n' "$CLEANED" | sed '/./,$!d'
  echo "$BEGIN"
  echo "30 3 * * * cd $ROOT && bash scripts/backup.sh >/dev/null 2>>$ERRORS"
  echo "30 4 * * 0 cd $ROOT && bash scripts/restore-drill.sh --from-s3 >/dev/null 2>>$ERRORS"
  echo "$END"
} | crontab -

echo "Расписание установлено:"
crontab -l | sed -n "/^${BEGIN}\$/,/^${END}\$/p"
echo
echo "Проверьте вручную прямо сейчас: bash scripts/backup.sh && bash scripts/restore-drill.sh --from-s3"
