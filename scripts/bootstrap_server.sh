#!/usr/bin/env bash
# Первичная подготовка боевого VPS (Ubuntu 24.04) под AutoSlot. Запускать под root:
#
#   bash bootstrap_server.sh
#
# Делает: обновление пакетов, часовой пояс, swap, Docker, ufw, fail2ban, пользователя deploy,
# клон репозитория в /opt/autoslot, .env с секретами и scripts/preflight.sh.
# Репозиторий приватный: первый запуск создаёт deploy key, печатает его и останавливается.
# Добавьте ключ в GitHub и запустите скрипт ещё раз.
# Повторный запуск безопасен: готовые шаги пропускаются, заполненные значения .env не перезаписываются.
# sshd_config скрипт не трогает (см. DEPLOY.md, раздел 1).
set -euo pipefail

DOMAIN="autoslot.kz"
REPO_URL="git@github.com:is-lamour/auto-slot.git"
APP_DIR="/opt/autoslot"
BACKUP_DIR="/opt/autoslot-backups"
APP_USER="deploy"
SWAP_GB=4
TIMEZONE="Asia/Almaty"

[ "$(id -u)" -eq 0 ] || { echo "Запустите под root" >&2; exit 1; }
export DEBIAN_FRONTEND=noninteractive

APP_HOME="/home/$APP_USER"
DEPLOY_KEY="$APP_HOME/.ssh/autoslot_deploy"
as_app() { sudo -u "$APP_USER" -H "$@"; }

echo "── Пакеты ──"
apt-get update
apt-get -y -o Dpkg::Options::=--force-confold upgrade
apt-get install -y ca-certificates curl git sudo ufw rclone gnupg openssl fail2ban unattended-upgrades cron

echo "── Часовой пояс $TIMEZONE ──"
if [ "$(timedatectl show -p Timezone --value)" != "$TIMEZONE" ]; then
  timedatectl set-timezone "$TIMEZONE"
  systemctl restart cron # cron читает часовой пояс только при старте
fi

echo "── Swap ${SWAP_GB} ГБ ──"
if ! swapon --show=NAME --noheadings | grep -qx /swapfile; then
  [ -f /swapfile ] || fallocate -l "${SWAP_GB}G" /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
fi
grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
echo 'vm.swappiness=10' > /etc/sysctl.d/99-autoslot-swap.conf
sysctl -q -p /etc/sysctl.d/99-autoslot-swap.conf

echo "── Docker ──"
command -v docker > /dev/null || curl -fsSL https://get.docker.com | sh
docker compose version
systemctl enable --now docker fail2ban

echo "── Firewall ──"
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp # HTTP/3
ufw --force enable

echo "── Пользователь $APP_USER ──"
id "$APP_USER" > /dev/null 2>&1 || adduser --disabled-password --gecos "" "$APP_USER"
usermod -aG sudo,docker "$APP_USER"
# Пароля у пользователя нет, поэтому sudo без пароля. Группа docker и так равна root по правам.
echo "$APP_USER ALL=(ALL) NOPASSWD:ALL" > "/etc/sudoers.d/90-$APP_USER"
chmod 440 "/etc/sudoers.d/90-$APP_USER"
visudo -cf "/etc/sudoers.d/90-$APP_USER" > /dev/null
install -d -m 700 -o "$APP_USER" -g "$APP_USER" "$APP_HOME/.ssh"
# Вход по SSH под deploy теми же ключами, что и под root (если они есть)
if [ -s /root/.ssh/authorized_keys ] && [ ! -e "$APP_HOME/.ssh/authorized_keys" ]; then
  install -m 600 -o "$APP_USER" -g "$APP_USER" /root/.ssh/authorized_keys "$APP_HOME/.ssh/authorized_keys"
fi
install -d -o "$APP_USER" -g "$APP_USER" "$APP_DIR"
install -d -m 700 -o "$APP_USER" -g "$APP_USER" "$BACKUP_DIR"

echo "── Код ──"
if [ ! -d "$APP_DIR/.git" ]; then
  [ -f "$DEPLOY_KEY" ] || as_app ssh-keygen -q -t ed25519 -N "" -C "autoslot-prod" -f "$DEPLOY_KEY"
  SSH_CMD="ssh -i $DEPLOY_KEY -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new"
  if ! as_app env GIT_SSH_COMMAND="$SSH_CMD" git ls-remote "$REPO_URL" HEAD > /dev/null 2>&1; then
    echo
    echo "GitHub пока не принимает deploy key. Добавьте его: репозиторий → Settings → Deploy keys →"
    echo "Add deploy key (галочку «Allow write access» НЕ ставить), затем запустите скрипт ещё раз:"
    echo
    cat "$DEPLOY_KEY.pub"
    exit 0
  fi
  as_app env GIT_SSH_COMMAND="$SSH_CMD" git clone "$REPO_URL" "$APP_DIR"
  # Чтобы scripts/update.sh мог делать git pull тем же ключом
  as_app git -C "$APP_DIR" config core.sshCommand "$SSH_CMD"
fi
cd "$APP_DIR"

echo "── .env ──"
[ -f .env ] || cp .env.prod.example .env
# Заполняет только пустое значение KEY=
fill() { grep -q "^$1=." .env || sed -i "s|^$1=.*|$1=$2|" .env; }
sed -i "s|^DOMAIN=.*|DOMAIN=$DOMAIN|" .env
fill POSTGRES_PASSWORD "$(openssl rand -hex 24)"
fill JWT_SECRET "$(openssl rand -hex 32)"
fill TELEGRAM_WEBHOOK_SECRET "$(openssl rand -hex 32)"
fill SUPERADMIN_API_KEY "$(openssl rand -hex 32)"
fill BACKUP_PASSPHRASE "$(openssl rand -base64 32)"
chown "$APP_USER:$APP_USER" .env
chmod 600 .env

echo "── Preflight ──"
as_app bash scripts/preflight.sh || true

cat << EOF

Сервер подготовлен. Дальше работайте под пользователем $APP_USER:  su - $APP_USER  (или ssh $APP_USER@<IP>)

1. Впишите в $APP_DIR/.env: TELEGRAM_BOT_TOKEN, TELEGRAM_BOT_USERNAME, ALERT_TELEGRAM_CHAT_ID,
   BACKUP_S3_REMOTE и/или BACKUP_GDRIVE_REMOTE (после \`rclone config\` под $APP_USER, DEPLOY.md раздел 7).
2. Сохраните все секреты из .env в менеджере паролей. Без BACKUP_PASSPHRASE копии вне сервера не расшифровать.
3. Повторяйте  bash scripts/preflight.sh , пока не останется ни одного FAIL.
4. Запуск:  docker compose up -d --build   затем  bash scripts/install-cron.sh
EOF
