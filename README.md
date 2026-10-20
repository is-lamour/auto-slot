# AutoSlot KZ

SaaS-платформа онлайн-записи для СТО и автосервисов. Сейчас в репозитории: **backend + Telegram-бот**
и **клиентский виджет записи** (`/b/:slug`). Админ-панель мастера — следующий шаг.

## Быстрый старт (Docker)

```bash
cp .env.example .env            # заполните TELEGRAM_BOT_TOKEN (необязательно для первого запуска)
docker compose up --build       # Postgres → миграции Alembic → FastAPI
```

- Swagger: http://localhost:8000/docs (только в dev: при `APP_ENV=prod` `/docs`, `/redoc` и `/openapi.json` отключены)
- Health: http://localhost:8000/health

Демо-данные (СТО «Nomad Auto», 3 поста, 5 услуг, график Пн–Сб с обедом):

```bash
docker compose exec backend python -m app.scripts.seed
# → Создано: Nomad Auto → /api/v1/public/nomad-auto
# → Привязка Telegram: https://t.me/<бот>?start=<токен>
```

Откройте ссылку привязки в Telegram — чат привяжется к СТО, и новые записи будут приходить туда.

## Локальная разработка (без Docker)

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
# нужен PostgreSQL 13+ с расширением btree_gist (входит в postgresql-contrib)
cp ../.env.example .env         # DATABASE_URL уже указывает на localhost
alembic upgrade head
python -m app.scripts.seed
uvicorn app.main:app --reload
```

## Тесты

Тесты идут на **реальном PostgreSQL** (иначе EXCLUDE-констрейнт не проверить):

```bash
cd backend
pytest -q                                  # БД autoslot_test создаётся и мигрируется сама
TEST_DATABASE_URL=postgresql+asyncpg://user:pass@host/db pytest   # другая БД
```

Покрыто: математика слотов, телефоны, констрейнт БД, публичное API, гонки (20 параллельных запросов
на один слот), Telegram (рендер, кнопки, права, идемпотентность), истечение `pending`, webhook, rate limit.

### Демо-ролики (Playwright)

```bash
cd frontend
npm run video       # два ролика WebM: клиент с телефона (390×844) и администратор СТО (1920×1080)
npm run video:mp4   # MP4 H.264 в tests/video/out (нужен ffmpeg в PATH: winget install Gyan.FFmpeg)
```

Свой стенд (порты 8200 / 5193, БД `autoslot_video_e2e`, сид `demo`), время остановлено на вторник 3 ноября 2026,
10:00 по Алматы — и на сервере (`DEV_FIXED_NOW`), и в браузере, поэтому повторная запись даёт тот же ролик.
Другой момент: `VIDEO_FIXED_NOW=2026-12-01T10:00:00+05:00 npm run video` (будний день). Сценарии —
`frontend/tests/video/*.video.ts`, в обычный `npx playwright test` они не входят.

## Фронтенд (клиентский виджет записи)

React + Vite + TypeScript + Tailwind. Запуск рядом с backend (см. выше):

```bash
cd frontend
npm install
npm run dev          # http://localhost:5173/b/nomad-auto  (запрос /api проксируется на 127.0.0.1:8000)
```

Другие команды: `npm test` (vitest), `npm run build` (проверка типов + сборка в `dist/`), `npm run typecheck`.

**Открыть на телефоне:** `npm run mobile:tunnel` (dev-сервер) или `npm run mobile:tunnel:build` (сборка + preview, стабильнее) —
поднимает vite с `--host`, туннель Cloudflare (без аккаунта и пароля) и печатает QR-код в консоль. Backend запускается отдельно.
На Windows всё одним запуском: `.\run-mobile-test.cmd` в корне (или двойной клик) — Docker с пересборкой backend, миграции, сид, туннель и QR.
Раннер запускает `npm run mobile:tunnel:docker`: после выдачи адреса туннеля backend пересоздаётся с `ADMIN_BASE_URL=<адрес туннеля>`, поэтому ссылка `/login` из бота открывается на телефоне.
Если на ноутбуке ссылка не открывается («не удаётся найти сервер»), это DNS: открывайте её с телефона, по мобильному интернету.

**Быстрая проверка на ПК и по Wi-Fi (Windows):** `.\start-dev.cmd` (или двойной клик). Только БД в Docker, backend — `uvicorn --reload` из
`backend\.venv` на `0.0.0.0:8000`, фронтенд — Vite на `0.0.0.0:5173`, миграции накатываются сами. Скрипт определяет IPv4 в Wi-Fi/LAN и
печатает «Для проверки на ПК: http://localhost:5173» и «Для проверки с телефона: http://\<IP\>:5173» (+ QR). `ADMIN_BASE_URL` подставляется
процессу backend на лету (`.env` не меняется), поэтому ссылки входа и приглашений открываются и с телефона. Опции: `-Seed` (демо-СТО `nomad-auto` и `test-sto` для кнопок лендинга: профиль `demo`, чат-заглушка `900000002`, без которого виджет записи закрыт),
`-DryRun` (показать план без запуска), `-LanIp <адрес>`. Если телефон не открывает страницу — разрешите node/python в брандмауэре Windows
для «Частных сетей» (подсказка печатается скриптом). Без туннеля и без пересборки Docker-образа: в отличие от `run-mobile-test.cmd`.

**Сценарий водителя:** услуга → дата и время (ближайший день со свободным временем выбирается сам) → имя, телефон, авто → талон-подтверждение
с кнопками «Позвонить» и «В календарь» (.ics). Шаги привязаны к адресу (`?s=time`), поэтому системная кнопка «назад» на телефоне
возвращает на предыдущий шаг. Данные водителя запоминаются на устройстве.

### Оформление и кастомизация

Нейтральная база («бетон и асфальт») + один фирменный цвет. Всё оформление — CSS-переменные (`src/index.css`),
поэтому тема СТО подменяется без пересборки и без правок компонентов:

| Токен | Что окрашивает |
|---|---|
| `--brand` / `--brand-foreground` | главные кнопки, выбранное время, шкала шагов. Цвет текста на заливке (тёмный/белый) выбирается автоматически по контрасту |
| `--radius` | скругление интерфейса (`sharp` / `soft` / `round`) |
| `--background`, `--surface`, `--foreground`, … | нейтральная палитра, есть тёмная тема (по настройке устройства) |

Посмотреть, как будет выглядеть цвет СТО, можно прямо в адресе: `/b/nomad-auto?brand=2563eb&radius=round`.
Когда в админке появятся настройки оформления, backend начнёт отдавать `theme: { brand, radius, logoUrl }` в `GET /public/{slug}` —
фронтенд этот контракт уже читает (`OrgTheme` в `src/types`).

### Структура

```text
frontend/src/
├── api/            # fetch-клиент, ошибки API, кэш слотов (60 с)
├── components/ui/  # Button, Field, Alert, Skeleton
├── components/booking/  # шаги, шапка, прогресс, табличка госномера, талон
├── lib/            # даты в поясе СТО, телефон, тема, .ics, тексты (strings.ts — задел под казахский)
├── pages/client/   # BookingPage — сборка сценария
└── test/           # unit-тесты и сквозной сценарий записи на подменённом API
```

## Публичное API

| Метод | Путь | Назначение |
|---|---|---|
| GET | `/api/v1/public/{slug}` | СТО и активные услуги |
| GET | `/api/v1/public/{slug}/slots?date=YYYY-MM-DD&service_id=…` | свободное время старта (`"HH:MM"` в поясе СТО) |
| POST | `/api/v1/public/{slug}/book` | создать запись → `201` / `409` (слот занят) / `422` |

Пример тела `POST /book`:

```json
{
  "service_id": "…", "date": "2026-10-13", "time": "10:00",
  "client_name": "Болат", "client_phone": "8 (701) 123-45-67",
  "car_brand_model": "Toyota Camry 70, 2021", "car_plate": "123ABC02", "comment": "Стук спереди"
}
```

## Как устроена защита от двойной брони

Главная гарантия — не код приложения, а **констрейнт PostgreSQL**:

```sql
EXCLUDE USING gist (work_bay_id WITH =, tstzrange(start_time, end_time) WITH &&)
WHERE (status IN ('pending', 'confirmed'))
```

Приложение вычисляет свободные посты и пытается вставить запись в SAVEPOINT. Если параллельная
транзакция успела занять пост, БД вернёт `23P01`, и мы пробуем следующий пост; когда посты кончились — `409`.
Интервалы полуоткрытые `[start, end)`: записи `10:00–10:30` и `10:30–11:00` не конфликтуют.
`rejected` / `cancelled` / `completed` пост не занимают.

## Модель данных: что добавлено к брифу

| Что | Зачем |
|---|---|
| `work_bays.sort_order` | порядок автоподбора поста |
| `organizations.telegram_bind_token_hash` / `_expires_at` | SHA-256 одноразового токена привязки чата и срок его жизни (7 дней); открытый токен виден один раз при выпуске, после привязки гасится |
| `organizations.auto_confirm` | сразу `confirmed` вместо `pending` |
| `organizations.slot_step_minutes`, `min_lead_minutes` | шаг сетки (30) и «не раньше чем через N минут» (30) |
| `organizations.pending_timeout_minutes`, `pending_timeout_action` | авто-`confirm`/`reject` неотвеченных заявок (30 мин, `reject`) |
| `schedule_exceptions` | дата-выходной (праздник) |
| `bookings.tg_message_id` | обновление сообщения в Telegram при смене статуса |

`schedule_rules`: на день может быть **несколько окон** (так делается обед); строка с `is_day_off` или отсутствие строк = выходной.

## Telegram

1. Создайте бота у [@BotFather](https://t.me/BotFather), впишите `TELEGRAM_BOT_TOKEN` и `TELEGRAM_BOT_USERNAME` в `.env`.
2. **Dev:** `TELEGRAM_MODE=polling` — ничего больше не нужно.
3. **Prod:** `TELEGRAM_MODE=webhook`, `TELEGRAM_WEBHOOK_BASE_URL=https://ваш-домен`, `TELEGRAM_WEBHOOK_SECRET=<длинная случайная строка>`.
   Webhook регистрируется при старте и проверяет секретный заголовок.

Команды: `/start <токен>` — привязка чата, `/today` — записи на сегодня, `/login` — ссылка входа в админку (только в личке).
Кнопки: `Подтвердить` / `Отклонить` → после подтверждения `Выполнено` / `Отменить`. Нажимать может только привязанный чат.

Если Telegram недоступен или токен неверный, API **продолжает работать** — запись клиентов важнее уведомлений.

## Админ-API (в Swagger: кнопка Authorize → Bearer)

Вход без паролей: `/login` в боте → ссылка `ADMIN_BASE_URL/admin/auth?token=…` (одноразовая, 10 мин) →
фронтенд делает `POST /api/v1/admin/auth/verify-magic-link {"token": …}` и получает JWT (`Authorization: Bearer …`, 12 ч).
Токен хранится в БД только в виде SHA-256; новая ссылка гасит прежние; отвязка чата от СТО отзывает и ссылку, и сессию.
Организация всегда берётся из JWT — ни один параметр запроса не позволяет выбрать чужое СТО (чужие записи/услуги/посты → 404).

| Метод | Путь | Что делает |
|---|---|---|
| GET | `/admin/auth/me` | текущее СТО (проверка сессии) |
| GET | `/admin/bookings?from_date&to_date[&work_bay_id][&status=…]` | записи периода (≤ 93 дней), даты в поясе СТО |
| POST | `/admin/bookings/quick` | Quick Booking: сразу `confirmed`, `source=manual_admin`, без проверки графика/min_lead; пересечение на посту по-прежнему невозможно |
| PATCH | `/admin/bookings/{id}/status` | `confirmed` / `rejected` / `cancelled` / `completed` по таблице переходов; сообщение в Telegram обновляется |

### Настройка СТО (все роуты тоже под Bearer и в скоупе своего СТО)

| Метод | Путь | Что делает |
|---|---|---|
| GET / POST | `/admin/work-bays` | посты (активные и архивные) / добавить |
| PATCH | `/admin/work-bays/{id}` | имя, `sort_order`, `is_active`. Отключить пост с активными будущими записями нельзя → `409 bay_has_active_bookings` |
| GET / POST | `/admin/services` | услуги (включая скрытые) / добавить (цена в валюте СТО до 100 000 000, 5–720 мин) |
| PATCH | `/admin/services/{id}` | любые поля, скрыть = `is_active=false` (уже созданные записи не меняются) |
| GET / PATCH | `/admin/organization` | профиль, настройки записи (`auto_confirm`, шаг слотов, min_lead, таймаут pending) и `theme` {`brand` `#RRGGBB`, `radius` sharp/soft/round, `logo_url`, `banner_url` — data-URL png/jpeg/webp до 400 КБ (или старая https-ссылка)} `timezone` из списка (10 поясов СНГ без летнего времени) и `currency` (13 валют: KZT, RUB, KGS, UZS, BYN, AZN, GEL, AMD, TJS, MDL, TMT, USD, EUR; меняется только подпись, суммы не пересчитываются). `slug` не меняется; смена `timezone` → `409 conflict`, пока есть активные будущие записи. Для новых СТО `auto_confirm` по умолчанию `true` |
| GET / PUT | `/admin/schedule` | недельный график: ровно 7 дней, у дня несколько окон (обед = два окна) или `is_day_off`; PUT атомарный. В ответе — будущие исключения |
| POST / DELETE | `/admin/schedule/exceptions[/{id}]` | выходной на дату или **разовая рабочая смена** `start_time–end_time` (она заменяет график этого дня недели). Одно исключение на дату → иначе `409 conflict` |

Публичный `GET /public/{slug}` теперь отдаёт `theme` в формате `{brand, radius, logoUrl, bannerUrl}` — именно его читает виджет.
Изменение графика не отменяет уже созданные записи — оно влияет только на новые слоты.

## Ограничения MVP (осознанные)

- **Rate limit** хранится в памяти процесса — достаточно для одного инстанса. За прокси включите `TRUST_PROXY=true`;
  при нескольких инстансах лимиты нужно вынести на уровень Caddy/Nginx или в Redis.
- **Миграции** накатываются при старте контейнера — безопасно для одной реплики backend.
- **Нет создания СТО из интерфейса** (пока сид-скрипт). Ролей в админке нет: вход получает тот, чей личный чат привязан к СТО (`/login` работает только в личке бота).
- **Сессия админки** — только JWT без отзыва по одной сессии; отзыв — отвязка чата или смена `JWT_SECRET` (выкинет всех).
- **Интерфейс только на русском**; тексты вынесены в `frontend/src/lib/strings.ts` для будущего казахского языка.
