# Как вносить изменения в AutoSlot

`main` — это то, что работает на [autoslot.kz](https://autoslot.kz). Напрямую в `main` не коммитим:
каждое изменение идёт через отдельную ветку и Pull Request с зелёным CI.

## 1. Ветка от свежего main

```bash
git checkout main
git pull --ff-only
git checkout -b feature/short-name
```

Префиксы: `feature/` — новая функциональность, `fix/` — исправление, `chore/` — инфраструктура, документация, зависимости.

## 2. Проверка перед коммитом

Одна команда из корня репозитория — те же шаги, что выполняет CI:

```bash
bash scripts/check.sh          # Git Bash, Linux, macOS
```

```powershell
.\scripts\check.ps1            # Windows PowerShell
```

| Шаг | Команда внутри |
|---|---|
| Backend: линтер | `python -m ruff check .` |
| Backend: тесты | `python -m pytest -q` |
| Frontend: типы | `npm run typecheck` |
| Frontend: тесты | `npm test` (vitest) |
| Frontend: сборка | `npm run build` |
| Скрипты | `bash -n scripts/*.sh` |

Флаги `--backend` и `--frontend` запускают только свою половину. Полный прогон занимает около 4 минут.

Что нужно один раз:

- `backend/.venv` с зависимостями из `backend/requirements-dev.txt`. На Windows `pip install -r requirements-dev.txt`
  падает на `uvloop` (пакет только для Linux) — ставьте остальные пакеты без него.
- `cd frontend && npm ci`.
- Тестовая PostgreSQL. По умолчанию скрипт ждёт её на `127.0.0.1:15432`:

  ```bash
  docker run -d --name autoslot-test-pg -e POSTGRES_USER=autoslot -e POSTGRES_PASSWORD=autoslot -p 127.0.0.1:15432:5432 postgres:16-alpine
  ```

  Другая база — через переменную `TEST_DATABASE_URL`.

Playwright E2E в проверку не входит (нужен поднятый стек): `cd frontend && npm run e2e`.

Перед каждым коммитом обновите `SYSTEM_CONTEXT.md`: суть изменений, новые эндпоинты, миграции и переменные окружения, счётчики тестов.

## 3. Push и Pull Request

```bash
git push -u origin feature/short-name
```

Git напечатает ссылку вида `https://github.com/is-lamour/auto-slot/pull/new/feature/short-name` — откройте её,
проверьте, что base = `main`, и нажмите **Create pull request**.

CI (`.github/workflows/ci.yml`) запускается на каждый Pull Request в `main` и на каждый push в `main`.
На push в ветку без открытого PR CI не запускается — экономим минуты GitHub Actions, поэтому шаг 2 обязателен.

Мёржим только при зелёном CI. После мёржа ветку удаляем.

## 4. Обновление боевого сервера после мёржа

На сервере под пользователем `deploy`:

```bash
cd /opt/autoslot && bash scripts/update.sh
```

Скрипт снимает дамп БД, выполняет `git pull --ff-only` и `docker compose up -d --build` (миграции накатит сервис `migrate`),
а в конце печатает готовую команду отката. Без успешного дампа обновление не начинается.

Запасной вариант, если `update.sh` недоступен, — вручную и **без страховочного дампа**:

```bash
cd /opt/autoslot && git pull --ff-only && docker compose up -d --build
```

После обновления проверьте `https://autoslot.kz/health`. Откат и остальное — в [DEPLOY.md](DEPLOY.md).
