#!/usr/bin/env bash
# Ставит расписание бэкапов в crontab текущего пользователя (он должен входить в группу docker).
#
#   bash scripts/install-cron.sh            # поставить или обновить
#   bash scripts/install-cron.sh --remove   # убрать
#
#   03:30 ежедневно      — scripts/backup.sh (дамп, шифрование, копия в S3)
#   04:30 по воскресеньям — scripts/restore-drill.sh --from-s3 (скачать копию из S3 и развернуть её);
#                           пока BACKUP_S3_REMOTE не задан — без --from-s3 (последний локальный дамп).
#                           Настроили S3 — запустите скрипт ещё раз, строка заменится.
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
# Без хранилища проверять по воскресеньям можно только локальный дамп
DRILL="bash scripts/restore-drill.sh"
[ -z "$(env_get BACKUP_S3_REMOTE)" ] || DRILL="$DRILL --from-s3"
{
  printf '%s\n' "$CLEANED" | sed '/./,$!d'
  echo "$BEGIN"
  echo "30 3 * * * cd $ROOT && bash scripts/backup.sh >/dev/null 2>>$ERRORS"
  echo "30 4 * * 0 cd $ROOT && $DRILL >/dev/null 2>>$ERRORS"
  echo "$END"
} | crontab -

echo "Расписание установлено:"
crontab -l | sed -n "/^${BEGIN}\$/,/^${END}\$/p"
echo
if [ -z "$(env_get BACKUP_S3_REMOTE)" ]; then
  echo "ВНИМАНИЕ: BACKUP_S3_REMOTE не задан — бэкапы остаются только на этом сервере, по воскресеньям проверяется"
  echo "локальный дамп и приходит напоминание. Когда настроите S3 (DEPLOY.md, раздел 7), запустите этот скрипт ещё раз."
  echo
fi
echo "Проверьте вручную прямо сейчас: bash scripts/backup.sh && $DRILL"
