# Деплой AutoSlot KZ на VPS (Ubuntu 22.04/24.04)

Стек: **Caddy** (HTTPS + SPA + прокси `/api`) → **backend** (FastAPI) → **PostgreSQL**. Наружу открыты только 80 и 443.

> **Статус на 2026-10-09: продакшен запущен.** `https://autoslot.kz`, сервер Hoster.kz (Алматы) `89.207.253.46`, Ubuntu 24.04, установлен через `scripts/bootstrap_server.sh`, проект и cron — под пользователем `deploy`. Домен делегирован, сертификат Let's Encrypt выпущен, все сервисы `healthy`, первое СТО создано через `/superadmin`.
> **Ещё не сделано:** S3-хранилище для копий вне сервера (бэкапы пока только локальные, см. раздел 7), внешний мониторинг `/health` (раздел 8), отключение входа по паролю в SSH (раздел 1).

## 0. Что нужно заранее

- VPS с Ubuntu 24.04 и root/sudo-доступом, публичный IP, **от 2 vCPU и 2 ГБ памяти** (лучше 4 ГБ: фронтенд собирается на самом сервере).
- **Сервер и хранилище бэкапов — в Казахстане** (Hoster.kz, PS.kz, Cloud24 и т. п.): в базе лежат телефоны клиентов, это персональные данные, и зона `.kz` тоже требует размещения в стране. Актуальные требования уточните у регистратора.
- Домен, у которого **A-записи `домен` и `www.домен` указывают на IP сервера** (иначе сертификат не выпустится). `www` нужен только для редиректа на основной адрес.
- Бот от [@BotFather](https://t.me/BotFather): токен и username. Для прода — отдельный бот, не тот, что в разработке.
- S3-совместимое хранилище (бакет + ключи доступа) для копий бэкапа вне сервера. Временная альтернатива на пилоте — Google Drive владельца (раздел 7, «Google Drive»; копии за пределами РК — с оговорками).
- Чат Telegram для технических алертов: ваш личный чат с ботом или отдельная группа, куда добавлен бот.

### Быстрый путь: `scripts/bootstrap_server.sh`

Скрипт выполняет разделы 1–2 за вас на чистой Ubuntu 24.04. Домен в нём зафиксирован: `autoslot.kz`. Репозиторий приватный, поэтому скрипт копируется на сервер вручную и запускается под root дважды:

```bash
scp scripts/bootstrap_server.sh root@<IP>:/root/       # со своего компьютера
ssh root@<IP>
bash /root/bootstrap_server.sh    # 1-й запуск: всё ставит, печатает deploy key и останавливается
# GitHub → репозиторий → Settings → Deploy keys → Add deploy key (без «Allow write access»)
bash /root/bootstrap_server.sh    # 2-й запуск: клон в /opt/autoslot, .env, preflight
```

Что он делает: обновляет пакеты, ставит часовой пояс `Asia/Almaty` (по нему идёт cron бэкапов), создаёт swap 4 ГБ, ставит Docker, `rclone`, `gnupg`, `fail2ban`, `ufw` (открыты 22, 80, 443/tcp и 443/udp), создаёт пользователя `deploy` (группы `sudo` и `docker`, sudo без пароля, SSH-ключи скопированы у root), отдаёт ему `/opt/autoslot` и `/opt/autoslot-backups`, клонирует репозиторий ключом `/home/deploy/.ssh/autoslot_deploy`, создаёт `.env` из `.env.prod.example` и вписывает в пустые поля сгенерированные `POSTGRES_PASSWORD`, `JWT_SECRET`, `TELEGRAM_WEBHOOK_SECRET`, `SUPERADMIN_API_KEY`, `BACKUP_PASSPHRASE`, затем запускает `scripts/preflight.sh`. Повторный запуск безопасен: заполненные значения `.env` не перезаписываются. `sshd_config` скрипт не меняет.

Дальше работайте под `deploy` (`su - deploy` или `ssh deploy@<IP>`): впишите в `/opt/autoslot/.env` `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `ALERT_TELEGRAM_CHAT_ID`, настройте `rclone config` и `BACKUP_S3_REMOTE` (раздел 2), сохраните секреты в менеджере паролей, добейтесь `preflight.sh` без `[FAIL]` и переходите к разделу 3. Первый preflight ожидаемо покажет `[FAIL]` по токену бота, а до делегирования домена — и по A-записи.

Ручной путь — разделы 1–2 ниже.

## 1. Docker

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates curl git ufw rclone gnupg fail2ban unattended-upgrades
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER && newgrp docker      # docker без sudo
sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw allow 443/udp && sudo ufw enable
```

Сервер смотрит в интернет, поэтому сразу:

- **SSH только по ключу.** Работайте под обычным пользователем с sudo, не под root. Когда вход по ключу проверен, в `/etc/ssh/sshd_config` поставьте `PasswordAuthentication no` и `PermitRootLogin no`, затем `sudo systemctl restart ssh`. Текущую сессию не закрывайте, пока не убедитесь, что новая открывается.
- **Обновления безопасности:** `sudo dpkg-reconfigure -plow unattended-upgrades`. `fail2ban` после установки уже защищает SSH от перебора.
- **Swap**, если памяти меньше 4 ГБ (без него сборка фронтенда может упасть):

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 2. Код и настройки

```bash
sudo mkdir -p /opt/autoslot && sudo chown $USER /opt/autoslot
sudo mkdir -p /opt/autoslot-backups && sudo chown $(id -un):$(id -gn) /opt/autoslot-backups && sudo chmod 700 /opt/autoslot-backups
git clone https://github.com/is-lamour/auto-slot.git /opt/autoslot && cd /opt/autoslot
cp .env.prod.example .env && chmod 600 .env
```

Заполните `.env` (подсказки по генерации — в самом файле):

```bash
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
echo "JWT_SECRET=$(openssl rand -base64 48 | tr '+/' '-_' | tr -d '=')"
echo "TELEGRAM_WEBHOOK_SECRET=$(openssl rand -hex 32)"
echo "SUPERADMIN_API_KEY=$(openssl rand -hex 32)"
echo "BACKUP_PASSPHRASE=$(openssl rand -base64 32)"
```

Впишите результаты, `DOMAIN`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `ALERT_TELEGRAM_CHAT_ID`. Без обязательных значений compose откажется стартовать и скажет, чего не хватает.

**Все секреты из `.env` сохраните в менеджере паролей.** Особенно `BACKUP_PASSPHRASE`: если сервер потерян, без этого пароля копии вне сервера (S3, Google Drive) не расшифровать.

Хранилище бэкапов: `rclone config` → новый remote типа `s3` (провайдер `Other`, `no_check_bucket=true`, ключи и endpoint — из панели хостинга), назовите его, например, `autoslot-s3`. В `.env`: `BACKUP_S3_REMOTE=autoslot-s3:<бакет>/db`. Проверка: `rclone lsf autoslot-s3:<бакет>`. Бакет — с версионированием, ключ сервера — без права удаления, lifecycle 7/4/3 (раздел 7). Вместо S3 или вместе с ним — Google Drive с копией каждый час (`BACKUP_GDRIVE_REMOTE`, раздел 7, «Google Drive»).

### Проверка сервера перед запуском

```bash
bash scripts/preflight.sh
```

Скрипт ничего не меняет. Он проверяет то, что иначе выяснится уже после запуска: доступен ли с этого сервера `api.telegram.org` (если нет — бот работать не будет, нужен другой хостинг) и Let's Encrypt, принят ли токен бота, указывают ли A-записи домена и `www` на этот сервер, свободны ли порты 80/443, хватает ли памяти и диска, доступно ли хранилище бэкапов. В чат алертов он шлёт тестовое сообщение — убедитесь, что оно пришло. Строки `[FAIL]` нужно исправить до запуска, `[WARN]` — прочитать.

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

**Смена ключа:** `bash scripts/rotate-superadmin-key.sh` (или `--yes` без вопроса). Скрипт генерирует ключ, атомарно заменяет строку в `.env` (права 600), выполняет `docker compose up -d --no-deps backend` и ждёт `healthy` (до 90 с, `ROTATE_HEALTH_TIMEOUT`). Ключ печатается один раз в терминал, в `backup.log` и Telegram уходит только факт смены (`пользователь@хост`). Если backend не поднялся, прежний `.env` возвращается, backend пересоздаётся с ним, а в чат уходит алерт. `docker compose restart` для смены ключа не подходит: он перезапускает контейнер со старым окружением. Все сессии `/superadmin` гаснут сразу (в cookie лежит отпечаток ключа); Bearer-скрипты нужно перевести на новый ключ.

```bash
curl -sS -X POST https://<домен>/api/v1/superadmin/organizations \
  -H "Authorization: Bearer $SUPERADMIN_API_KEY" -H "Content-Type: application/json" \
  -d '{"name":"Мой СТО","slug":"my-sto","phone":"+7 701 123 45 67","address":"Алматы, ул. Абая, 1","city":"Алматы"}'
```

Создаётся СТО с одним постом «Пост 1» и графиком Пн–Сб 09:00–18:00 (Вс выходной), без услуг: прайс владелец заводит в админке. **Пока владелец не привязал Telegram, онлайн-запись закрыта:** виджет показывает «Онлайн-запись временно недоступна, свяжитесь по телефону» с кнопкой звонка, а `POST …/book` отвечает `409 online_booking_unavailable` — иначе заявку никто бы не увидел. Токен привязки хранится только хэшем (SHA-256) и действует 7 дней: открытым он виден один раз, в этом ответе. Ответ содержит `booking_url`, `bind_token`, `bind_url` (`https://t.me/<бот>?start=<токен>` — личный чат) и `bind_group_url` (`…?startgroup=<токен>` — привязка группы; ссылки `null`, если не задан `TELEGRAM_BOT_USERNAME`). `slug` занят — `409`. Лимит: 20 запросов в минуту с IP.

**Веб-интерфейс.** То же без curl: `https://<домен>/superadmin`. Без входа страница уводит на `/superadmin/login`: введите там `SUPERADMIN_API_KEY` как пароль (менеджер паролей его сохранит). Сервер меняет ключ на cookie `autoslot_sa` (`HttpOnly`, `Secure`, `SameSite=Strict`, только для `/api/v1/superadmin`) на 7 дней (`SUPERADMIN_SESSION_DAYS`); сам ключ в браузере не хранится. Смена `SUPERADMIN_API_KEY` или `JWT_SECRET` завершает все сессии. `Authorization: Bearer` остаётся для curl и скриптов. После входа — таблица всех СТО с поиском и статусом Telegram. «Новое СТО» открывает форму, «Ссылки привязки» — окно со ссылками и готовым сообщением владельцу (ссылки запрашиваются отдельно по одному СТО, в списке токенов нет), «Войти в панель» открывает админку СТО в новой вкладке (доступно для привязанных СТО). Ссылки привязки одноразовы (после первой привязки токен меняется); у привязанного СТО окно предупреждает, что новая привязка заменит чат.

В `POST /api/v1/superadmin/organizations` необязательны `currency` и `timezone`: если не указаны, подставляются по коду страны телефона (+7 → KZT / Asia/Almaty, +996 → KGS / Asia/Bishkek, +375 → BYN / Europe/Minsk и т. д.). Миграция `0009` добавляет `organizations.currency` (по умолчанию `KZT`).

Вход для веб-интерфейса: `POST /api/v1/superadmin/auth/login` с телом `{"key": "…"}` (204 + cookie; 5 попыток/мин с IP), `GET …/auth/session` (204 — вошли, 401 — нет), `POST …/auth/logout`.

Дополнительные эндпоинты (Bearer-ключ или cookie сессии, 20 запросов/мин): `GET /api/v1/superadmin/organizations` (список: название, slug, телефон, город, `telegram_linked`), `GET /api/v1/superadmin/organizations/<slug>/links` (`booking_url`, срок действующей ссылки привязки `bind_link_expires_at`; `bind_url` и `bind_group_url` всегда `null`), `POST /api/v1/superadmin/organizations/<id>/bind-token` (выпускает новую ссылку привязки на 7 дней, прежняя перестаёт работать; открытый `bind_token`, `bind_url`, `bind_group_url`, `expires_at` — только в этом ответе; в панели это кнопка «Новая ссылка» в окне «Ссылки привязки»), `POST /api/v1/superadmin/organizations/<slug>/login-link` (одноразовая ссылка `…/admin/auth?token=…` на 10 минут; предыдущая живая ссылка этого СТО гасится; `404` — СТО нет, `409` — Telegram ещё не привязан).

**Локальная разработка без ключа.** Только при явном `ALLOW_DEV_SUPERADMIN=true` в `.env` (плюс `APP_ENV=dev`, пустой `SUPERADMIN_API_KEY` и `ADMIN_BASE_URL` на `localhost`/`127.0.0.1`) бэкенд принимает ключ `dev-superadmin-secret-key-123456`; страница `/superadmin/login` в `npm run dev` показывает его с кнопкой «Войти с dev-ключом». По умолчанию флаг выключен, а в проде (`APP_ENV=prod` или публичный `ADMIN_BASE_URL`) игнорируется: без `SUPERADMIN_API_KEY` API отвечает 404. На сервере этот флаг не задавайте.

Памятки: `docs/MANUAL_FOR_FOUNDER.md` (для вас), `docs/MANUAL_FOR_AUTO_SERVICE.md` (для владельцев и мастеров СТО).

### Привязка Telegram-группы

Откройте `bind_group_url`, выберите группу и подтвердите. Привязать группу может только её администратор (не анонимный). Карточки записей приходят в группу, «Подтвердить/Отклонить» нажимает любой участник, в карточке остаётся его имя. Вход в админку: только в личке с ботом (`/login`) у того, кто привязал группу; в группе ссылка не выдаётся никогда. Один человек может быть владельцем только одного СТО. При превращении группы в супергруппу привязка переносится автоматически.

## 5. Проверка

```bash
curl -fsS https://ВАШ-ДОМЕН/health                                    # {"status":"ok"}
curl -sI https://ВАШ-ДОМЕН/docs | head -1                              # HTTP/2 404 (документация закрыта: и в Caddy, и в самом backend при APP_ENV=prod)
curl -s "https://api.telegram.org/bot<ТОКЕН>/getWebhookInfo"           # url=https://ВАШ-ДОМЕН/api/v1/webhooks/telegram, без last_error_message
curl -sI https://www.ВАШ-ДОМЕН/ | grep -i '^location'                   # location: https://ВАШ-ДОМЕН/
curl -sI https://ВАШ-ДОМЕН/health | grep -i x-request-id                # идентификатор запроса есть в каждом ответе
docker compose logs --tail 5 backend                                    # строки в JSON, без адресов запросов
```

- `https://ВАШ-ДОМЕН/b/my-sto` — виджет записи.
- В боте владельца команда `/login` → ссылка → админка `https://ВАШ-ДОМЕН/admin`.
- Тестовая запись с телефона: в боте должна прийти карточка с кнопками «Подтвердить»/«Отклонить».

## 6. Обновление

```bash
cd /opt/autoslot && bash scripts/update.sh
```

Скрипт делает по порядку: проверка свободного места (`check_disk`) → дамп БД (`scripts/backup.sh pre-update`) → `git pull --ff-only` → `docker compose up -d --build` (миграции накатит сервис `migrate`) → `docker image prune -f` → `docker builder prune -f --filter until=168h` (кэш сборки старше недели). Если дамп не получился, обновление **не начинается**. В конце (и при сбое тоже) печатается готовая команда отката с прежним коммитом и именем дампа; при сбое уходит алерт в Telegram.

**Свободное место.** `update.sh` и `backup.sh` перед работой вызывают `check_disk` (`scripts/lib.sh`): проверяется раздел с docker-хранилищем (`docker info`, если он недоступен — `/`). Свободно меньше 10% **или** меньше 3 ГБ — скрипт останавливается с понятной ошибкой, пишет строку в `backup.log` и шлёт алерт в Telegram; ни дамп, ни сборка не начинаются. Пороги меняются в `.env`: `DISK_MIN_FREE_PERCENT` (10) и `DISK_MIN_FREE_GB` (3). Освободить место: `docker builder prune -af && docker image prune -af`.

### Откат после неудачного обновления

Миграция упала или после обновления что-то сломалось — выполните команду, которую напечатал `update.sh`:

```bash
cd /opt/autoslot
git checkout <ПРЕЖНИЙ_КОММИТ> && bash scripts/restore.sh /opt/autoslot-backups/autoslot-ДАТА_ВРЕМЯ-pre-update.dump && docker compose up -d --build
```

`restore.sh` останавливает backend и caddy, снимает страховочный дамп текущего состояния, разворачивает дамп в **новую** базу и только после успешной проверки заменяет ею боевую (подробности — в разделе 7). Вернуться на свежий код потом: `git checkout main && bash scripts/update.sh`.

Записи, созданные между обновлением и откатом, при этом теряются — поэтому обновляйтесь в тихое время и сразу проверяйте раздел 5.

> Не восстанавливайте дамп командой `pg_restore --clean` в существующую базу. Она удаляет только то, что есть в дампе: таблицы более новой миграции остаются, а версия Alembic откатывается, и следующее обновление падает на «already exists».

## 7. Бэкапы PostgreSQL

Бэкап делает `scripts/backup.sh`:

1. Дамп (формат custom) пишется во временный файл и проверяется: `pg_dump` завершился без ошибки, файл не меньше 10 КБ, `pg_restore --list` читает его и видит таблицу `bookings`.
2. Копия шифруется (`gpg`, AES-256, пароль `BACKUP_PASSPHRASE`) и выгружается через `rclone` в каждое заданное хранилище — `BACKUP_S3_REMOTE` (S3 в Казахстане) и/или `BACKUP_GDRIVE_REMOTE` (Google Drive, ниже) — по схеме **7/4/3**: каждый день — в `<папка>/daily/`, по воскресеньям ещё и в `weekly/`, 1-го числа ещё и в `monthly/` (отдельная выгрузка в каждый префикс). Для каждой копии скрипт сверяет, что файл появился в хранилище и того же размера. Страховочные дампы `pre-update` / `pre-restore` уходят только в `daily/`. Сбой любого заданного хранилища — ошибка, даже если в другое копия легла.
3. Локальные дампы старше 14 дней удаляются **только после** успешного нового. **В S3 скрипт ничего не удаляет:** у ключа сервера нет права на удаление, старые копии убирают правила lifecycle бакета (ниже). Взлом сервера или ошибка в скрипте не сотрут копии в S3. На Google Drive таких правил нет — там старые копии удаляет сам скрипт (подробности ниже).

Локальный дамп лежит нешифрованным с правами 600 — им откатывают обновление. Наружу уходит только шифрованная копия. При любой ошибке — код возврата не 0, строка `ОШИБКА` в `/opt/autoslot-backups/backup.log` и **алерт в Telegram**. Если хранилище задано, а выгрузка не удалась, это ошибка (исключение — страховочные дампы `pre-update` и `pre-restore`: им достаточно локального файла).

**Локальный режим (хранилище ещё не подключено).** Пока не заданы ни `BACKUP_S3_REMOTE`, ни `BACKUP_GDRIVE_REMOTE`, `backup.sh` сохраняет только локальный дамп с той же ротацией (14 дней, `BACKUP_KEEP_DAYS`), пишет в лог строку `WARN` и завершается с кодом 0, без алерта. Воскресная проверка в cron в этом режиме разворачивает последний локальный дамп и присылает в Telegram напоминание, что копий вне сервера нет. Это временный режим: дамп лежит на одном диске с базой и при потере сервера пропадает вместе с ней.

**Подключение S3.** Хранилище — в Казахстане (см. раздел 0): в дампах телефоны и имена клиентов, это персональные данные. Подходит любой S3-совместимый сервис с регионом в РК (Яндекс Облако, регион Казахстан; PS.kz и др.). Требования к бакету:

1. **Версионирование включено.** Без удаления ключ сервера всё ещё может *перезаписать* объект; с версионированием прежняя версия остаётся.
2. **Ключ сервера — только запись и чтение, без удаления** (append-only). Нужны `PutObject`, `GetObject`, `ListBucket`; не нужны и не выдаются `DeleteObject`, `DeleteObjectVersion`, `PutBucketPolicy`, `PutLifecycleConfiguration`, `PutBucketVersioning`.
   - Яндекс Облако: отдельный сервисный аккаунт с ролью `storage.uploader` **только на этот бакет** (загрузка и чтение без удаления — сверьте с документацией роли), статический ключ доступа этого аккаунта — в `rclone config`.
   - Другой S3-провайдер: отдельный пользователь и политика бакета (формат `Principal` у каждого провайдера свой):

     ```json
     {
       "Version": "2012-10-17",
       "Statement": [{
         "Effect": "Allow",
         "Principal": { "<тип>": "<id пользователя бэкапов>" },
         "Action": ["s3:PutObject", "s3:GetObject", "s3:ListBucket"],
         "Resource": ["arn:aws:s3:::<бакет>", "arn:aws:s3:::<бакет>/*"]
       }]
     }
     ```

3. **Правила lifecycle** держат 7 ежедневных, 4 недельных и 3 месячных копии. Префиксы включают папку из `BACKUP_S3_REMOTE` (ниже — `db`). Сроки на день больше 7 / 28 / 92: lifecycle проходит раз в сутки, запас гарантирует нужное число копий. С версионированием истёкшая копия сначала становится прежней версией и удаляется через `NoncurrentDays`. Правило `db/autoslot-` за 30 дней уберёт копии прежней схемы из корня папки (разовая очистка, ничего запускать не нужно):

   ```json
   {
     "Rules": [
       { "ID": "daily-7",   "Status": "Enabled", "Filter": { "Prefix": "db/daily/" },   "Expiration": { "Days": 8 },  "NoncurrentVersionExpiration": { "NoncurrentDays": 30 } },
       { "ID": "weekly-4",  "Status": "Enabled", "Filter": { "Prefix": "db/weekly/" },  "Expiration": { "Days": 29 }, "NoncurrentVersionExpiration": { "NoncurrentDays": 30 } },
       { "ID": "monthly-3", "Status": "Enabled", "Filter": { "Prefix": "db/monthly/" }, "Expiration": { "Days": 93 }, "NoncurrentVersionExpiration": { "NoncurrentDays": 30 } },
       { "ID": "legacy-root", "Status": "Enabled", "Filter": { "Prefix": "db/autoslot-" }, "Expiration": { "Days": 30 }, "NoncurrentVersionExpiration": { "NoncurrentDays": 30 } },
       { "ID": "abort-multipart", "Status": "Enabled", "Filter": { "Prefix": "" }, "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 1 } }
     ]
   }
   ```

Версионирование и lifecycle включаются **админским** ключом владельца бакета — в консоли провайдера или `aws` CLI с вашего компьютера, не с сервера (у ключа сервера на это прав нет):

```bash
aws --endpoint-url https://<endpoint> s3api put-bucket-versioning --bucket <бакет> --versioning-configuration Status=Enabled
aws --endpoint-url https://<endpoint> s3api put-bucket-lifecycle-configuration --bucket <бакет> --lifecycle-configuration file://lifecycle.json
aws --endpoint-url https://<endpoint> s3api get-bucket-lifecycle-configuration --bucket <бакет>   # проверить
```

Затем на сервере (ключ — append-only из п. 2; `no_check_bucket=true`: rclone не пытается создать бакет, на это у ключа нет прав):

```bash
rclone config create autoslot-s3 s3 provider=Other no_check_bucket=true \
  access_key_id=<КЛЮЧ> secret_access_key=<СЕКРЕТ> endpoint=https://<endpoint-провайдера> acl=private
rclone lsf autoslot-s3:<бакет>                                      # доступ есть
# в .env:  BACKUP_S3_REMOTE=autoslot-s3:<бакет>/db
bash scripts/preflight.sh                                           # «удалить копию не может (append-only)» — [ OK ]
bash scripts/backup.sh && bash scripts/restore-drill.sh --from-s3   # вся цепочка: выгрузка, скачивание, расшифровка
bash scripts/install-cron.sh                                        # переставит воскресную проверку на копию из S3
```

`preflight.sh` пишет пробный файл `db/daily/.preflight-probe` и пробует его удалить: если удаление прошло, это `[FAIL]` — у ключа лишние права. Пробный файл уберёт правило `daily-7`.

Хотите убрать старые копии из корня папки сразу, не дожидаясь `legacy-root`: **после** первой копии в `daily/` и успешного `restore-drill.sh --from-s3` выполните с админским remote, не с ключом сервера: `rclone delete --max-depth 1 --include 'autoslot-*.dump.gpg' <админ-remote>:<бакет>/db`.

### Google Drive (копия каждый час)

Вместо S3 или вместе с ним копии можно складывать на Google Drive владельца. Что получится:

- В папке на Drive (ниже — `AutoSlot-backups`) появятся `hourly/` — копия **каждый час** в xx:15, хранится 48 ч; `daily/` — каждый день в 03:30, 8 дней; `weekly/` — по воскресеньям, 29 дней; `monthly/` — 1-го числа, 93 дня. Всего около 65 файлов, каждый размером с дамп (сейчас десятки КБ).
- Старые копии удаляет сам `backup.sh` после успешной выгрузки, по дате в имени файла (у Drive нет правил хранения, как lifecycle у S3). Удалённое ещё 30 дней лежит в корзине Drive.
- Сервер получает доступ **`drive.file`**: он видит и меняет **только файлы, которые создал сам**. Остальное содержимое вашего Drive ему не видно — можно использовать и основной аккаунт.
- Копии зашифрованы тем же `BACKUP_PASSPHRASE`, что и для S3.

**Ограничения — осознанно, до первой настоящей СТО:**

- **От взлома сервера копии на Drive не защищены.** Google не умеет выдать «запись без удаления», и токен сервера может удалить свои копии; корзина не спасает — через API файл удаляется сразу и навсегда. Защита — архив, недоступный серверу (скрипт Google Apps Script от имени владельца копирует копии в папку, которую токен сервера не видит), — сделать перед первой настоящей СТО. `preflight.sh` напоминает об этом строкой `[WARN]`.
- **Копии хранятся за пределами Казахстана** (серверы Google). Они зашифрованы, но внутри персональные данные клиентов СТО; допустимо ли это — уточнить у юриста до первой настоящей СТО (см. раздел 0).

**Шаг 1. Своё OAuth-приложение в Google Cloud** — один раз, в браузере на ноутбуке, под тем Google-аккаунтом, куда пойдут копии. Общий client ID rclone Google отключает в 2026 году, поэтому нужен свой (`preflight.sh` без него покажет `[FAIL]`). Названия пунктов консоли со временем меняются — ищите ближайшие по смыслу.

1. [console.cloud.google.com](https://console.cloud.google.com/) → список проектов вверху → **New project**, имя `autoslot-backups` → Create. Дальше всё — внутри этого проекта.
2. **APIs & Services → Library** → найдите **Google Drive API** → **Enable**.
3. **Google Auth Platform** (в старом интерфейсе — OAuth consent screen) → **Get started**: App name `AutoSlot backups`, ваш email, Audience — **External**, контактный email → Create.
4. **Data access → Add or remove scopes** → отметьте только `…/auth/drive.file` («See, edit, create, and delete only the specific Google Drive files you use with this app») → Update → **Save**.
5. **Clients → Create client** → Application type **Desktop app**, имя `rclone` → Create. **Client ID** и **Client secret** сохраните в менеджере паролей (не в чат и не в репозиторий).
6. **Audience → PUBLISH APP** → Confirm. Если кнопка серая («complete your configuration on the Branding page»), на странице **Branding** заполните Application home page и privacy policy link (`https://autoslot.kz`), в **Authorized domains** добавьте `autoslot.kz`, **логотип не загружайте** (с ним Google потребует проверку) → Save. **Обязательно:** пока приложение в статусе Testing, Google отзывает доступ через 7 дней, и копии молча перестанут выгружаться (придёт алерт). Проходить проверку Google (verification) не нужно — это личное приложение; при входе будет предупреждение «Google hasn't verified this app», это нормально.

**Шаг 2. rclone на ноутбуке** (Windows, права администратора не нужны): с [rclone.org/downloads](https://rclone.org/downloads/) скачайте `rclone-…-windows-amd64.zip` и распакуйте, например, в `%USERPROFILE%\rclone`. Он нужен только для одной команды `rclone authorize` в шаге 3 — у сервера нет браузера, вход в Google делается на ноутбуке.

**Шаг 3. Remote на сервере** — под `deploy`, в `/opt/autoslot`:

```bash
rclone version     # запомните версию (на Ubuntu 24.04 из apt — 1.60.x)
rclone config
```

Ответы на вопросы `rclone config`:

- `n` (New remote) → name: `autoslot-gdrive`
- Storage: `drive` (Google Drive)
- `client_id`: Client ID из шага 1; `client_secret`: Client secret из шага 1
- `scope`: **`drive.file`** (впишите текстом или выберите номер этого пункта)
- `service_account_file`: пусто (Enter); Edit advanced config: `n`
- Use auto config / web browser: **`n`** — rclone напечатает команду вида `rclone authorize "drive" "eyJ…"`
- На ноутбуке в PowerShell перейдите в папку с `rclone.exe` и выполните эту команду целиком, заменив начало на `.\rclone.exe`: `.\rclone.exe authorize "drive" "eyJ…"`. Откроется браузер: войдите в нужный аккаунт → «Google hasn't verified this app» → **Advanced** → **Go to AutoSlot backups (unsafe)** → **Continue**. В PowerShell появится блок между `Paste the following into your remote machine --->` и `<---End paste` — это токен: скопируйте его (в чат не отправляйте)
- На сервере вставьте токен в приглашение `config_token>`
- Configure this as a Shared Drive: `n` → Keep this remote: `y` → `q`

Токен rclone хранит в `~/.config/rclone/rclone.conf` пользователя `deploy` (права 600), не в `.env`. Если сервер не принимает токен из-за разницы версий, скачайте на ноутбук ту же версию, что показал `rclone version` на сервере (все версии — [downloads.rclone.org](https://downloads.rclone.org/)).

**Шаг 4. Включить и проверить:**

```bash
rclone lsf autoslot-gdrive:                    # пусто: ваших файлов сервер не видит, только свои
# в .env:  BACKUP_GDRIVE_REMOTE=autoslot-gdrive:AutoSlot-backups
bash scripts/preflight.sh                      # «свой client_id, доступ drive.file» и «запись … работает» — [ OK ]
bash scripts/backup.sh && bash scripts/backup.sh hourly
bash scripts/restore-drill.sh --from-gdrive    # скачать копию с Drive, расшифровать и развернуть — вся цепочка
bash scripts/install-cron.sh                   # добавит ежечасный бэкап и воскресную проверку с Drive
tail -5 /opt/autoslot-backups/backup.log
```

В веб-интерфейсе Drive появится папка `AutoSlot-backups` с `daily/` и `hourly/`. Файлы `.dump.gpg` зашифрованы: без `BACKUP_PASSPHRASE` их не открыть.

**Алерты.** Сбой выгрузки — алерт в Telegram. О сбое часовой копии — не чаще раза в 6 часов, а когда выгрузка снова заработала, приходит одно сообщение «часовые копии БД снова выгружаются». Самый вероятный сбой — Google отозвал доступ (приложение осталось в Testing, доступ удалён в настройках безопасности аккаунта): тогда в алерте прямо написано «токен доступа к autoslot-gdrive: недействителен» и команда для переавторизации.

**Новый токен** (когда пришёл такой алерт):

```bash
rclone config reconnect autoslot-gdrive:       # Use auto config? -> n, дальше как в шаге 3: rclone authorize на ноутбуке
bash scripts/backup.sh hourly && tail -2 /opt/autoslot-backups/backup.log
```

Проверить, что этот алерт действительно приходит: [myaccount.google.com/permissions](https://myaccount.google.com/permissions) → AutoSlot backups → удалить доступ → `bash scripts/backup.sh hourly` → в Telegram «токен … недействителен» → `rclone config reconnect autoslot-gdrive:`.

**Восстановление с Drive:**

```bash
rclone lsf autoslot-gdrive:AutoSlot-backups/hourly | sort | tail -n 3        # последние часовые копии
rclone copy autoslot-gdrive:AutoSlot-backups/hourly/<файл>.dump.gpg /opt/autoslot-backups/
bash scripts/restore.sh /opt/autoslot-backups/<файл>.dump.gpg
```

Копии старше 48 часов — в `daily/`, `weekly/`, `monthly/`. Можно и без rclone: скачайте файл из Drive в браузере и перенесите на сервер (`scp <файл> deploy@<IP>:/opt/autoslot-backups/`).

Каталог `/opt/autoslot-backups` должен принадлежать пользователю, от которого идут бэкапы. Если его нет или он чужой, скрипты ничего не делают и печатают готовую команду `sudo mkdir … && sudo chown … && sudo chmod 700 …`.

```bash
cd /opt/autoslot && bash scripts/backup.sh          # вручную
tail -3 /opt/autoslot-backups/backup.log             # последняя строка должна начинаться с OK
```

Расписание — одной командой (пользователь должен входить в группу `docker`; повторный запуск дублей не создаёт):

```bash
bash scripts/install-cron.sh
```

Она ставит в `crontab` ежедневный бэкап в 03:30, ежечасный `backup.sh hourly` в xx:15 (только если задан `BACKUP_GDRIVE_REMOTE`) и учебное восстановление по воскресеньям (время — по часам сервера): в 04:30 из S3, в 04:45 с Google Drive, а пока не задано ни одно хранилище — в 04:30 из последнего локального дампа. После подключения хранилища запустите её ещё раз. Убрать: `bash scripts/install-cron.sh --remove`.

Настройки — в `.env`: `BACKUP_S3_REMOTE`, `BACKUP_GDRIVE_REMOTE`, `BACKUP_PASSPHRASE`, `BACKUP_KEEP_DAYS` (14, только локальные дампы), `BACKUP_DIR`, `BACKUP_MIN_BYTES`, `BACKUP_MAX_AGE_HOURS` (36, см. ниже). В дампах — телефоны клиентов и токены привязки Telegram: храните их как секрет.

### Учебное восстановление

Бэкап, из которого ни разу не восстанавливались, — не бэкап. `scripts/restore-drill.sh` разворачивает последний дамп в отдельную базу, проверяет версию Alembic и наличие данных и удаляет её; боевую БД не трогает.

```bash
bash scripts/restore-drill.sh            # последний локальный дамп
bash scripts/restore-drill.sh --from-s3  # скачать последнюю копию из S3, расшифровать и развернуть — вся цепочка
bash scripts/restore-drill.sh --from-gdrive  # то же с Google Drive (самая свежая из hourly/ и daily/)
```

Скрипт заодно проверяет свежесть: если последнему бэкапу больше 36 часов, значит ежедневный бэкап перестал выполняться — это ошибка с алертом. **Выполните оба варианта один раз до запуска** (без S3 — только первый); дальше проверку раз в неделю запускает cron.

### Восстановление

Из локального дампа или из копии в S3 (скачайте её: `rclone copy autoslot-s3:<бакет>/db/daily/<файл>.dump.gpg .`; копии старше недели — в `weekly/` и `monthly/`). Если копию перезаписали, прежнюю версию из версионированного бакета достаёт `rclone copy --s3-version-at "<дата и время до перезаписи>" …`:

```bash
bash scripts/restore.sh /opt/autoslot-backups/autoslot-ДАТА_ВРЕМЯ.dump
bash scripts/restore.sh ./autoslot-ДАТА_ВРЕМЯ.dump.gpg        # копия из S3: расшифрует сам, нужен BACKUP_PASSPHRASE в .env
docker compose up -d --build
```

Что делает скрипт: проверяет дамп → просит подтвердить (ввести имя базы; `--yes` — без вопроса) → останавливает backend и caddy → снимает страховочный дамп текущей базы (`…-pre-restore.dump`) → разворачивает дамп в новую базу → проверяет её → заменяет ею боевую. Сбой на любом шаге до замены оставляет текущую базу нетронутой. Сервисы обратно он не запускает: в конце печатает версию схемы в базе и в коде и подсказывает, можно ли сразу делать `docker compose up -d --build` (если код не старше дампа, недостающие миграции накатятся сами).

Если текущая база повреждена и не дампится, добавьте `--no-safety-dump`.

**Сервер потерян целиком.** Новый VPS → разделы 1–2 (тот же `.env` из менеджера паролей, тот же `BACKUP_PASSPHRASE`) → `docker compose up -d --build` → скачать последнюю копию из S3 или с Google Drive (для Drive — заново шаг 3 подраздела «Google Drive» или скачать файл в браузере) → `bash scripts/restore.sh <файл>.dump.gpg` → `docker compose up -d` → `bash scripts/install-cron.sh`. Сертификат Caddy выпустит заново, вебхук Telegram backend поставит сам.

## 8. Мониторинг, логи и алерты

- **Внешний мониторинг — обязательно, настраивается снаружи.** В UptimeRobot или Better Stack добавьте проверку `https://ВАШ-ДОМЕН/health` раз в 1–5 минут с ожиданием ответа 200 и текста `"status":"ok"` (эндпоинт ходит в базу, так что ловит и её падение). Оповещение — в Telegram или на почту. Алерты самого backend не заменяют его: упавший сервер о себе не сообщит.
- **Алерты в Telegram** (`ALERT_TELEGRAM_CHAT_ID`) приходят при необработанной ошибке backend (ответ 500), сбое обработки апдейта Telegram, сбое фонового воркера, сбое бэкапа, учебного восстановления или обновления. В сообщении — метод и путь запроса, тип ошибки, место в коде и `request_id`; текста ошибки, тела запроса и телефонов там нет. Одна и та же ошибка приходит не чаще раза в 10 минут, со счётчиком пропущенных повторов.
- **Разбор ошибки по `request_id`.** Идентификатор запроса выдаёт Caddy; он есть в заголовке ответа `X-Request-Id`, в теле ответа 500, в алерте, в access-логе Caddy и в логах backend:

```bash
docker compose logs --since 24h backend | grep <request_id>     # запись с полной трассировкой
docker compose logs --since 24h caddy   | grep <request_id>     # сам запрос: адрес, статус, время, IP
```

- **Формат логов.** Backend в проде пишет по одной JSON-строке на событие (`ts`, `level`, `logger`, `msg`, `request_id`, `exc`). HTTP-запросы пишет только Caddy, тоже в JSON; токены входа и талонов в адресах заменены на `***`. Ротация — Docker'ом, 5 файлов по 10 МБ на сервис.
- **Вебхук Telegram** на сбой обработчика отвечает 200 (и шлёт алерт): иначе Telegram повторял бы один и тот же апдейт и задерживал остальные. Цена — такое нажатие кнопки в боте теряется, мастеру нужно нажать ещё раз.

## Полезное

- Сертификаты лежат в томе `caddy_data` — не удаляйте его (`docker compose down` без `-v` безопасен; `down -v` сотрёт и БД, и сертификаты).
- Webhook ставится бэкендом при каждом старте; сменили домен или токен — просто `docker compose up -d`.
- Ограничения запросов хранятся в памяти одного процесса backend: не масштабируйте backend на несколько реплик без переноса лимитов в Caddy/Redis.
- Логи: `docker compose logs --since 1h backend`. Перезапуск: `docker compose restart backend`. Формат и разбор ошибок — раздел 8.
- Вход по паролю хэшируется в отдельных потоках (не больше 4 одновременно) и не останавливает остальные запросы.
- Запросы к API больше 2 МБ Caddy отклоняет с кодом 413 (лимит `request_body` в `Caddyfile`).
- Уведомление о записи, не дошедшее до Telegram (сбой сети, лимит 429, рестарт), досылается автоматически раз в минуту в течение суток; таймер авто-отклонения pending стартует с доставки. Вебхук при сбое на старте переустанавливается сам — в логах backend должно появиться `Telegram webhook set`.
- Суточный лимит записей из виджета: `BOOKING_DAILY_LIMIT_PER_ORG` (80 на одно СТО, по БД). Суточного лимита по IP нет (за одним адресом мобильного оператора — тысячи абонентов); переменная `BOOKING_DAILY_LIMIT_PER_IP` больше не используется, её можно убрать из `.env`. Кроме того: не больше 10 запросов на запись в минуту с одного IP и не больше 2 активных записей на один номер телефона в одном СТО. Слоты виджет берёт неделями одним запросом (`GET /public/<slug>/slots/range`, 60 запросов/мин с IP).
- Сессия мастера в админке — 30 дней (`ADMIN_SESSION_HOURS=720`). Если в `.env` сервера осталась строка `ADMIN_SESSION_HOURS=12`, удалите её или поставьте 720, иначе сессия останется 12 часов. Записи, которые мастер создаёт из админки, не ограничены.
- Защита от ботов без капчи: в форме записи есть скрытое поле-ловушка `user_note` (человек его не видит); запрос с заполненным полем отклоняется с `422`, запись не создаётся.
- Новые СТО создаются с ручным подтверждением записей (`auto_confirm=false`, миграция `0011` меняет только значение по умолчанию; у существующих СТО настройка не трогается). Автоподтверждение владелец включает сам в «Настройках».
- Миграция `0010` добавляет в `bookings` снимок услуги (`service_name`, `price`, `currency`, `duration_min`) и заполняет его у существующих записей: название и цена — из услуги, валюта — из СТО, длительность — фактическая (конец минус начало). После неё правка прайса и смена валюты не меняют уже созданные записи.
- Версии Python-зависимостей зафиксированы в `backend/requirements.txt` (генерируется из `requirements.in`, см. шапку файла).
