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

### Новые СТО без консоли: Superadmin API

В `.env` задайте `SUPERADMIN_API_KEY` (не короче 32 символов, `openssl rand -hex 32`) и перезапустите backend. Без ключа эндпоинт отвечает 404.

```bash
curl -sS -X POST https://<домен>/api/v1/superadmin/organizations \
  -H "Authorization: Bearer $SUPERADMIN_API_KEY" -H "Content-Type: application/json" \
  -d '{"name":"Мой СТО","slug":"my-sto","phone":"+7 701 123 45 67","address":"Алматы, ул. Абая, 1","city":"Алматы"}'
```

Создаётся СТО с одним постом «Пост 1» и графиком Пн–Сб 09:00–18:00 (Вс выходной), без услуг: прайс владелец заводит в админке. **Пока владелец не привязал Telegram, онлайн-запись закрыта:** виджет показывает «Онлайн-запись временно недоступна, свяжитесь по телефону» с кнопкой звонка, а `POST …/book` отвечает `409 online_booking_unavailable` — иначе заявку никто бы не увидел. Ответ содержит `booking_url`, `bind_token`, `bind_url` (`https://t.me/<бот>?start=<токен>` — личный чат) и `bind_group_url` (`…?startgroup=<токен>` — привязка группы; ссылки `null`, если не задан `TELEGRAM_BOT_USERNAME`). `slug` занят — `409`. Лимит: 20 запросов в минуту с IP.

**Веб-интерфейс.** То же без curl: `https://<домен>/superadmin`. Без входа страница уводит на `/superadmin/login`: введите там `SUPERADMIN_API_KEY` как пароль (менеджер паролей его сохранит). Сервер меняет ключ на cookie `autoslot_sa` (`HttpOnly`, `Secure`, `SameSite=Strict`, только для `/api/v1/superadmin`) на 7 дней (`SUPERADMIN_SESSION_DAYS`); сам ключ в браузере не хранится. Смена `SUPERADMIN_API_KEY` или `JWT_SECRET` завершает все сессии. `Authorization: Bearer` остаётся для curl и скриптов. После входа — таблица всех СТО с поиском и статусом Telegram. «Новое СТО» открывает форму, «Ссылки привязки» — окно со ссылками и готовым сообщением владельцу (ссылки запрашиваются отдельно по одному СТО, в списке токенов нет), «Войти в панель» открывает админку СТО в новой вкладке (доступно для привязанных СТО). Ссылки привязки одноразовы (после первой привязки токен меняется); у привязанного СТО окно предупреждает, что новая привязка заменит чат.

В `POST /api/v1/superadmin/organizations` необязательны `currency` и `timezone`: если не указаны, подставляются по коду страны телефона (+7 → KZT / Asia/Almaty, +996 → KGS / Asia/Bishkek, +375 → BYN / Europe/Minsk и т. д.). Миграция `0009` добавляет `organizations.currency` (по умолчанию `KZT`).

Вход для веб-интерфейса: `POST /api/v1/superadmin/auth/login` с телом `{"key": "…"}` (204 + cookie; 5 попыток/мин с IP), `GET …/auth/session` (204 — вошли, 401 — нет), `POST …/auth/logout`.

Дополнительные эндпоинты (Bearer-ключ или cookie сессии, 20 запросов/мин): `GET /api/v1/superadmin/organizations` (список: название, slug, телефон, город, `telegram_linked`), `GET /api/v1/superadmin/organizations/<slug>/links` (`booking_url`, `bind_url`, `bind_group_url`), `POST /api/v1/superadmin/organizations/<slug>/login-link` (одноразовая ссылка `…/admin/auth?token=…` на 10 минут; предыдущая живая ссылка этого СТО гасится; `404` — СТО нет, `409` — Telegram ещё не привязан).

**Локальная разработка без ключа.** Только при явном `ALLOW_DEV_SUPERADMIN=true` в `.env` (плюс `APP_ENV=dev`, пустой `SUPERADMIN_API_KEY` и `ADMIN_BASE_URL` на `localhost`/`127.0.0.1`) бэкенд принимает ключ `dev-superadmin-secret-key-123456`; страница `/superadmin/login` в `npm run dev` показывает его с кнопкой «Войти с dev-ключом». По умолчанию флаг выключен, а в проде (`APP_ENV=prod` или публичный `ADMIN_BASE_URL`) игнорируется: без `SUPERADMIN_API_KEY` API отвечает 404. На сервере этот флаг не задавайте.

Памятки: `docs/MANUAL_FOR_FOUNDER.md` (для вас), `docs/MANUAL_FOR_AUTO_SERVICE.md` (для владельцев и мастеров СТО).

### Привязка Telegram-группы

Откройте `bind_group_url`, выберите группу и подтвердите. Привязать группу может только её администратор (не анонимный). Карточки записей приходят в группу, «Подтвердить/Отклонить» нажимает любой участник, в карточке остаётся его имя. Вход в админку: только в личке с ботом (`/login`) у того, кто привязал группу; в группе ссылка не выдаётся никогда. Один человек может быть владельцем только одного СТО. При превращении группы в супергруппу привязка переносится автоматически.

## 5. Проверка

```bash
curl -fsS https://ВАШ-ДОМЕН/health                                    # {"status":"ok"}
curl -sI https://ВАШ-ДОМЕН/docs | head -1                              # HTTP/2 404 (документация закрыта: и в Caddy, и в самом backend при APP_ENV=prod)
curl -s "https://api.telegram.org/bot<ТОКЕН>/getWebhookInfo"           # url=https://ВАШ-ДОМЕН/api/v1/webhooks/telegram, без last_error_message
```

- `https://ВАШ-ДОМЕН/b/my-sto` — виджет записи.
- В боте владельца команда `/login` → ссылка → админка `https://ВАШ-ДОМЕН/admin`.
- Тестовая запись с телефона: в боте должна прийти карточка с кнопками «Подтвердить»/«Отклонить».

## 6. Обновление

```bash
cd /opt/autoslot && bash scripts/update.sh
```

Скрипт делает по порядку: дамп БД (`scripts/backup.sh pre-update`) → `git pull --ff-only` → `docker compose up -d --build` (миграции накатит сервис `migrate`) → `docker image prune -f`. Если дамп не получился, обновление **не начинается**. В конце печатается прежний коммит — он нужен для отката.

### Откат после неудачного обновления

Миграция упала или после обновления что-то сломалось:

```bash
cd /opt/autoslot
docker compose stop backend caddy
git checkout <ПРЕЖНИЙ_КОММИТ>                       # его напечатал update.sh
# вернуть БД к состоянию до обновления:
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' \
  < /opt/autoslot-backups/autoslot-ДАТА_ВРЕМЯ-pre-update.dump
docker compose up -d --build
```

Записи, созданные между обновлением и откатом, при этом теряются — поэтому обновляйтесь в тихое время и сразу проверяйте раздел 5.

## 7. Бэкапы PostgreSQL

Бэкап делает `scripts/backup.sh`: дамп (формат custom) пишется во временный файл и становится бэкапом только после проверок — `pg_dump` завершился без ошибки, файл не меньше 10 КБ, `pg_restore --list` читает его и видит таблицу `bookings`. Старые дампы (по умолчанию старше 14 дней) удаляются **только после** успешного нового. При любой ошибке — код возврата не 0 и строка `ОШИБКА` в `/opt/autoslot-backups/backup.log`.

```bash
cd /opt/autoslot && bash scripts/backup.sh          # вручную
tail -3 /opt/autoslot-backups/backup.log             # последняя строка должна начинаться с OK
```

Ежедневно в 03:30 — `crontab -e` (пользователь должен входить в группу `docker`):

```cron
30 3 * * * cd /opt/autoslot && bash scripts/backup.sh >/dev/null 2>>/opt/autoslot-backups/cron-errors.log
```

Настройки (переменные окружения перед командой): `BACKUP_DIR` (куда складывать), `BACKUP_KEEP_DAYS` (сколько хранить), `BACKUP_MIN_BYTES` (минимальный размер дампа).

**Копия вне сервера — обязательно.** Дамп на том же диске не спасёт при потере VPS. Минимум — раз в сутки забирать свежий файл на другой хост или в облако, например с вашего компьютера:

```bash
rsync -av --include='autoslot-*.dump' --exclude='*' user@СЕРВЕР:/opt/autoslot-backups/ ./autoslot-backups/
```

(или `rclone copy /opt/autoslot-backups remote:autoslot-backups --include 'autoslot-*.dump'` в том же cron после бэкапа). В дампах — телефоны клиентов и токены привязки Telegram: храните их как секрет.

### Восстановление

В существующую БД; текущие данные будут **заменены** содержимым дампа:

```bash
docker compose stop backend caddy
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' \
  < /opt/autoslot-backups/autoslot-ДАТА_ВРЕМЯ.dump
docker compose up -d
```

**Учебное восстановление — один раз до запуска и после каждого крупного обновления.** Проверяет, что дамп действительно разворачивается, не трогая боевую БД:

```bash
DUMP=$(ls -t /opt/autoslot-backups/autoslot-*.dump | head -1)
docker compose exec -T db sh -c 'createdb -U "$POSTGRES_USER" restore_check'
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d restore_check --no-owner' < "$DUMP"
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d restore_check -c "select count(*) from bookings; select count(*) from organizations;"'
docker compose exec -T db sh -c 'dropdb -U "$POSTGRES_USER" restore_check'
```

## Полезное

- Сертификаты лежат в томе `caddy_data` — не удаляйте его (`docker compose down` без `-v` безопасен; `down -v` сотрёт и БД, и сертификаты).
- Webhook ставится бэкендом при каждом старте; сменили домен или токен — просто `docker compose up -d`.
- Ограничения запросов хранятся в памяти одного процесса backend: не масштабируйте backend на несколько реплик без переноса лимитов в Caddy/Redis.
- Логи: `docker compose logs --since 1h backend`. Перезапуск: `docker compose restart backend`.
- Логи контейнеров ротируются Docker'ом (5 файлов по 10 МБ на сервис, см. `x-logging` в compose). HTTP-запросы пишет Caddy в JSON (`docker compose logs caddy`); токены входа и талонов в адресах заменены на `***`. У backend access-лог отключён, остаются ошибки и события приложения.
- Запросы к API больше 2 МБ Caddy отклоняет с кодом 413 (лимит `request_body` в `Caddyfile`).
- Уведомление о записи, не дошедшее до Telegram (сбой сети, лимит 429, рестарт), досылается автоматически раз в минуту в течение суток; таймер авто-отклонения pending стартует с доставки. Вебхук при сбое на старте переустанавливается сам — в логах backend должно появиться `Telegram webhook set`.
- Суточный лимит записей из виджета: `BOOKING_DAILY_LIMIT_PER_ORG` (80 на одно СТО, по БД). Суточного лимита по IP нет (за одним адресом мобильного оператора — тысячи абонентов); переменная `BOOKING_DAILY_LIMIT_PER_IP` больше не используется, её можно убрать из `.env`. Кроме того: не больше 10 запросов на запись в минуту с одного IP и не больше 2 активных записей на один номер телефона в одном СТО. Слоты виджет берёт неделями одним запросом (`GET /public/<slug>/slots/range`, 60 запросов/мин с IP).
- Сессия мастера в админке — 30 дней (`ADMIN_SESSION_HOURS=720`). Если в `.env` сервера осталась строка `ADMIN_SESSION_HOURS=12`, удалите её или поставьте 720, иначе сессия останется 12 часов. Записи, которые мастер создаёт из админки, не ограничены.
- Защита от ботов без капчи: в форме записи есть скрытое поле-ловушка `user_note` (человек его не видит); запрос с заполненным полем отклоняется с `422`, запись не создаётся.
- Новые СТО создаются с ручным подтверждением записей (`auto_confirm=false`, миграция `0011` меняет только значение по умолчанию; у существующих СТО настройка не трогается). Автоподтверждение владелец включает сам в «Настройках».
- Миграция `0010` добавляет в `bookings` снимок услуги (`service_name`, `price`, `currency`, `duration_min`) и заполняет его у существующих записей: название и цена — из услуги, валюта — из СТО, длительность — фактическая (конец минус начало). После неё правка прайса и смена валюты не меняют уже созданные записи.
- Версии Python-зависимостей зафиксированы в `backend/requirements.txt` (генерируется из `requirements.in`, см. шапку файла).
