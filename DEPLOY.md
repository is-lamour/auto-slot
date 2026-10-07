# Деплой AutoSlot KZ на VPS (Ubuntu 22.04/24.04)

Стек: **Caddy** (HTTPS + SPA + прокси `/api`) → **backend** (FastAPI) → **PostgreSQL**. Наружу открыты только 80 и 443.

## 0. Что нужно заранее

- VPS с Ubuntu и root/sudo-доступом, публичный IP.
- Домен, у которого **A-запись указывает на IP сервера** (иначе сертификат не выпустится).
- Бот от [@BotFather](https://t.me/BotFather): токен и username.

## 1. Docker

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates curl git ufw
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER && newgrp docker      # docker без sudo
sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw allow 443/udp && sudo ufw enable
```

## 2. Код и настройки

```bash
sudo mkdir -p /opt/autoslot && sudo chown $USER /opt/autoslot
git clone https://github.com/is-lamour/auto-slot.git /opt/autoslot && cd /opt/autoslot
cp .env.prod.example .env && chmod 600 .env
```

Заполните `.env` (подсказки по генерации — в самом файле):

```bash
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
echo "JWT_SECRET=$(openssl rand -base64 48 | tr '+/' '-_' | tr -d '=')"
echo "TELEGRAM_WEBHOOK_SECRET=$(openssl rand -hex 32)"
```

Впишите результаты, `DOMAIN`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`. Без обязательных значений compose откажется стартовать и скажет, чего не хватает.

## 3. Запуск

```bash
docker compose up -d --build        # COMPOSE_FILE=docker-compose.prod.yml уже в .env
docker compose ps                   # db, backend, caddy — healthy/running; migrate — Exited (0)
docker compose logs -f backend caddy
```

Порядок старта: `db` (healthy) → `migrate` (`alembic upgrade head`, завершается) → `backend` (healthy) → `caddy`.
Если `migrate` упал, backend не стартует: `docker compose logs migrate`.

## 4. Первая организация (seed)

```bash
docker compose run --rm backend python -m app.scripts.seed --slug my-sto --name "Мой СТО"
```

Создаёт СТО с тремя постами, пятью демо-услугами и графиком Пн–Сб 09:00–20:00 (потом правится в админке) и печатает ссылку привязки Telegram `https://t.me/<бот>?start=<токен>`. Откройте её с телефона владельца и нажмите Start. Команда идемпотентна.

## 5. Проверка

```bash
curl -fsS https://ВАШ-ДОМЕН/health                                    # {"status":"ok"}
curl -sI https://ВАШ-ДОМЕН/docs | head -1                              # HTTP/2 404 (документация закрыта)
curl -s "https://api.telegram.org/bot<ТОКЕН>/getWebhookInfo"           # url=https://ВАШ-ДОМЕН/api/v1/webhooks/telegram, без last_error_message
```

- `https://ВАШ-ДОМЕН/b/my-sto` — виджет записи.
- В боте владельца команда `/login` → ссылка → админка `https://ВАШ-ДОМЕН/admin`.
- Тестовая запись с телефона: в боте должна прийти карточка с кнопками «Подтвердить»/«Отклонить».

## 6. Обновление

```bash
cd /opt/autoslot && git pull
docker compose up -d --build        # миграции накатятся сами (сервис migrate)
docker image prune -f
```

## 7. Бэкапы PostgreSQL

Ручной дамп (сжатый, формат custom):

```bash
mkdir -p /opt/autoslot-backups
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' \
  > /opt/autoslot-backups/autoslot-$(date +%F_%H%M).dump
```

Ежедневно в 03:30 с хранением 14 дней — `crontab -e`:

```cron
30 3 * * * cd /opt/autoslot && docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > /opt/autoslot-backups/autoslot-$(date +\%F).dump && find /opt/autoslot-backups -name 'autoslot-*.dump' -mtime +14 -delete
```

Восстановление (в **пустую** БД; текущие данные будут заменены):

```bash
docker compose stop backend caddy
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' \
  < /opt/autoslot-backups/autoslot-ДАТА.dump
docker compose up -d
```

Храните копии не только на этом сервере (`scp`/`rclone` в облако или на другой хост) и хотя бы раз проверьте восстановление.

## Полезное

- Сертификаты лежат в томе `caddy_data` — не удаляйте его (`docker compose down` без `-v` безопасен; `down -v` сотрёт и БД, и сертификаты).
- Webhook ставится бэкендом при каждом старте; сменили домен или токен — просто `docker compose up -d`.
- Ограничения запросов хранятся в памяти одного процесса backend: не масштабируйте backend на несколько реплик без переноса лимитов в Caddy/Redis.
- Логи: `docker compose logs --since 1h backend`. Перезапуск: `docker compose restart backend`.
