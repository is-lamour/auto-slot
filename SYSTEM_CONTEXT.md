# AutoSlot KZ — Architecture & Current State Snapshot

## 1. Product Summary
SaaS online-booking platform for auto services (car repair, oil change, tire fitting) in Kazakhstan.
- Architecture: Multi-tenant (Single Tenant Booking Widget flow via `/b/{slug}`, Admin Panel via `/admin`).
- Stack: FastAPI (Python 3.11+), PostgreSQL 16 (SQLAlchemy 2.0 async, Alembic), aiogram 3.x, React (Vite, TS, Tailwind CSS).
- Testing Environment:
  - Backend: Docker PG on port 15432 (`autoslot-test-pg`). 191 tests passing.
  - Frontend: 90 tests passing (vitest), `tsc --noEmit` clean, `npm run build` succeeds.
  - **E2E (Playwright, mobile Chromium 390x844):** `cd frontend; npm run e2e` (= `npx playwright test`). 2 tests pass in ~20s: `tests/e2e/booking.spec.ts` (driver flow -> ticket `/b/nomad-auto/t/<token>`, reached via the "Посмотреть талон" banner because the widget stays on `/b/:slug` after booking) and `tests/e2e/admin.spec.ts` (master grid + Quick Booking). One command starts everything via `webServer`: backend on :8100 and vite on :5183, own DB `autoslot_e2e` on the test Postgres (:15432, container `autoslot-test-pg` must be running), recreated every run by `backend/app/scripts/e2e_prepare.py` (migrations, seed, `telegram_chat_id`, real JWT -> `tests/e2e/.auth/admin.json` storageState). The script refuses to drop any DB not ending in `_e2e`. Screenshots `tests/e2e/screenshots/{ticket,admin}.png`, reports and `.auth` are git-ignored (`.gitkeep` kept). vitest excludes `tests/e2e`.

## 2. Implemented Backend Core
- **Database Concurrency & Integrity:**
  - Double-booking prevented at DB level: `EXCLUDE USING gist (work_bay_id WITH =, tstzrange(start_time, end_time) WITH &&) WHERE (status IN ('pending', 'confirmed'))`.
  - Race condition prevention on work-bay deactivation vs booking: `FOR SHARE` on booking creation, `FOR UPDATE` on bay deactivation.
  - Multi-tenant isolation: Full scoping by `organization_id`; foreign resources return `404 Not Found`.
- **Time & Scheduling:**
  - DB stores UTC (`timestamptz`), slots computed in `organization.timezone` (Asia/Almaty UTC+5).
  - Schedule rules support multiple daily windows (lunch breaks) + `ScheduleException` (day off or one-off shift).
  - Pending reservation timeout auto-handling.
- **Client protection & tickets (no client account):**
  - Soft duplicate guard in `booking_service._check_client_limits` (public widget bookings only, scoped to organization): an active (`pending`/`confirmed`) booking of the same `client_phone` overlapping in time -> `409 duplicate_booking`; max 3 active future bookings per phone -> `409 too_many_bookings`. Adjacent slots are allowed; cancelled/rejected don't count. `pg_advisory_xact_lock` per (org, phone) serializes parallel requests. Multiple bays still allow different clients on the same time.
  - `bookings.manage_token_hash` (migration 0004, SHA-256, unique, nullable). `POST /book` returns `manage_token` once (`BookingCreated`); only the hash is stored. Manual/admin bookings have no token.
  - `GET /public/{slug}/bookings/{token}` — ticket (no client phone). `POST /public/{slug}/bookings/{token}/cancel` — client self-cancel (only active and not yet started; else `409 invalid_transition`); wrong token or foreign org -> `404`. Cancel updates the Telegram card and sends "Клиент отменил запись" (`telegram.notify_client_cancelled`).
  - `BookingPublic` now also has `car_brand_model`, `car_plate`.
- **Telegram Bot & Passwordless Auth:**
  - Owner auth: `/login` in private chat -> single-use magic-link (10 min TTL, SHA-256 in DB, invalidated on issue).
  - `POST /api/v1/admin/auth/verify-magic-link` yields 12-hour JWT (Bearer token).
  - Interactive bot alerts with inline buttons (`Confirm` / `Reject`) updating Telegram cards in real time.
- **API Endpoints Ready:**
  - Public: `GET /public/{slug}`, `GET /public/{slug}/slots`, `POST /public/{slug}/book`.
  - Admin Auth: `POST /admin/auth/verify-magic-link`, `GET /admin/auth/me`.
  - Admin Operations:
    - Bookings: `GET /admin/bookings`, `POST /admin/bookings/quick`, `PATCH /admin/bookings/{id}/status`.
    - Bays & Services: CRUD for `/admin/work-bays` (soft-archive only) and `/admin/services`.
    - Org & Theme: `GET /admin/organization`, `PATCH /admin/organization` (theme, booking rules).
    - Schedule: `GET /admin/schedule`, `PUT /admin/schedule`, `POST/DELETE /admin/schedule/exceptions`.

## 3. Frontend Current State
- **Public Widget (`/b/:slug`):**
  - 3-step mobile booking flow + ticket confirmation screen (.ics export).
  - Kazakhstan license plate input component.
  - Dynamic theming via CSS variables (`brand`, `radius`), dark mode support.
  - Localization support (`strings.ts`, ready for Kazakh/Russian). 50 tests passing.
- **Client tickets:** page `/b/:slug/t/:token` (`pages/client/TicketPage.tsx`) — status, copy link, two-step cancel. `Success` component is shared by "just booked" and the ticket page. Tickets are kept per slug in `localStorage` (`autoslot:tickets:{slug}`, `lib/tickets.ts`); `TicketBanner` on the service step shows "У вас есть запись …" for upcoming ones; closed tickets are pruned when the ticket page loads.
  - "Позже" date-strip button verified in headless Chrome at 390 and 1280 px: not cropped (trailing spacer works).
- **Admin Panel (`/admin`, Stage 1 done):**
  - Files: `api/admin.ts` (Bearer client, 401 → `clearToken()`), `lib/adminSession.ts` (localStorage JWT + subscribe, syncs across tabs), `lib/adminStrings.ts` (`ta` strings), `pages/admin/{AdminLayout,AuthPage,LoginPage,BookingsPage}.tsx`, `components/admin/{BookingCard,DayNav,QuickBookingSheet,StatusBadge}.tsx`, tests in `src/test/admin.test.tsx`.
  - **Auth (`/admin/auth?token=`, `/admin/login`):** magic-link exchange via `POST /admin/auth/verify-magic-link`. One token = one request (module-level in-flight map, protects against the StrictMode double effect burning the single-use token). `/admin/login` only explains `/login` in the bot (no password). `AdminLayout` checks `GET /admin/auth/me`; no token or 401 → redirect to `/admin/login` (with "session expired" note if there was a token). Network/5xx errors show "Повторить", they do not log out. `useAdminOrg()` gives the org inside the layout.
  - **Bookings (`/admin`, `/admin/bookings` redirects here):** one day at a time (`?d=YYYY-MM-DD`, default today in org timezone), `DayNav` (arrows, Сегодня, Завтра, date picker). Grouped by active work bays (empty bay = "Свободно"; archived bay shown only if it has bookings), sorted by time. Actions: pending → Подтвердить / Отклонить; confirmed → Завершить / Отменить. Reject/cancel need inline confirmation. `409 invalid_transition` → "Статус уже изменился" + silent reload of the same day (no skeleton flash). Cancelled/rejected hidden behind a toggle. Stale responses are discarded when switching days quickly.
  - **Quick Booking (`QuickBookingSheet`):** FAB "+ Запись", bottom sheet on mobile. Fields: service (active only), bay (default "any free"), date, time (`<input type=time>`, suggested next half hour — there is NO admin slots endpoint, so conflicts are caught by the backend), name, phone (+7, 10 digits), car, KZ plate, comment. `POST /admin/bookings/quick`; `409 slot_unavailable` stays in the form with a message; 422 field errors map back to fields. Creating on another day jumps to that day.
- **Admin management (Stage 2 done):** nav strip `AdminNav` in `AdminLayout`; pages `ServicesPage`, `BaysPage` (reorder renumbers sort_order 1..n; 409 -> inline message), `SchedulePage` (`lib/schedule.ts`: day = hours + breaks <-> API windows; exceptions add/delete), `SettingsPage` (profile + theme + live preview). Shared: `Modal`, `ResourceGate`, `ServiceForm`, `lib/useResource.ts`. `request()` handles 204. Tests: `src/test/admin-manage.test.tsx` (19). Not covered in UI: auto_confirm, slot_step, lead time, pending timeout settings (API supports them).
- **Pending Frontend Tasks:**
  - Admin panel not yet seen visually with live data / on a real phone (only tests + typecheck + build).
  - Not tested on a real phone yet (laptop and phone were on different networks).

## 4. Local Run (this machine, work laptop — no admin rights)
- Backend + DB: `docker compose up --build -d`. Local `docker-compose.override.yml` (git-ignored) moves DB port to `127.0.0.1:15433` (5432 is the unrelated Odoo). `.env` is copied from `.env.example`; DB password there is `change-me-in-prod`.
- Seed demo org "Nomad Auto" without `docker exec` (it triggers a permission prompt we can't grant): `cd backend; $env:DATABASE_URL='postgresql+asyncpg://autoslot:change-me-in-prod@127.0.0.1:15433/autoslot'; .\.venv\Scripts\python -m app.scripts.seed`.
- Node is not installed system-wide: portable v24 in `%LOCALAPPDATA%\node-portable\node-v24.21.0-win-x64` — prepend it to `PATH`. Frontend: `cd frontend; npm run dev -- --host` -> `http://localhost:5173/b/nomad-auto`.
- Phone testing: must be on the same network as the laptop (e.g. laptop on the phone's hotspot) and Windows Firewall must allow Node on private networks. A public tunnel was deliberately not set up (needs the user's OK).
- Backend venv is `backend/.venv` (requirements-dev installed). Avoid writing Cyrillic/backslash escapes through shell heredocs in python one-liners — use Write/Edit.
- Repo: https://github.com/is-lamour/auto-slot (branch `main`).

## 5. Work Rules for Next Sessions
- Do NOT re-read or rewrite existing backend business logic without explicit request.
- Keep tests green: always verify with `pytest` against port 15432 after changes.
- Focus on Frontend: React Admin UI, API integration with JWT Bearer, responsive mobile-first views.
- Run backend tests (from `backend/`): `TEST_DATABASE_URL=postgresql+asyncpg://autoslot:autoslot@127.0.0.1:15432/autoslot_test python -m pytest -q`
  (Docker Desktop must be running; if the container is gone: `docker run -d --name autoslot-test-pg -e POSTGRES_USER=autoslot -e POSTGRES_PASSWORD=autoslot -p 127.0.0.1:15432:5432 postgres:16-alpine`).
  Port 5432 on this machine belongs to an unrelated Odoo PostgreSQL — never use it.

## 6. Next Priorities (Stage 1 and Stage 2 of the admin UI are done)
Done in Stage 2 (this session, uncommitted): services, bays, schedule, settings screens + nav; see section 3. Verified only by tests/typecheck/build, not yet seen in a browser with live data.
1. Visual check of the admin panel with live data (user wants to review it). Login needs a JWT: normally via the Telegram bot `/login` (needs BotFather token + owner binding, user has not confirmed the bot is configured). Fallback offered: seed "Nomad Auto" and mint a JWT for the demo org directly (no Telegram).
2. Optional admin UI gaps: org settings `auto_confirm`, `slot_step_minutes`, `min_lead_minutes`, `pending_timeout_*` (API exists, no UI); header org name does not refresh after saving settings; mobile layout not checked on a real phone.
3. Real-device smoke test (hotspot or tunnel with the user's OK) with a live Telegram bot.
4. Pilot stages from the plan: first real deployment (infra files are ready, see "Production infrastructure" below), monitoring, CI, onboarding of the first STO.

## 7. Production infrastructure (Stage 3, files prepared; NOT yet run on a real server)
- Files: `docker-compose.prod.yml`, `Caddyfile`, `frontend/Dockerfile`, root `.dockerignore`, `.env.prod.example`, `DEPLOY.md` (Ubuntu VPS step by step, seed, checks, update, `pg_dump` backup + cron + restore).
- Stack: `db` (Postgres 16, no published ports) -> `migrate` (one-shot `alembic upgrade head`) -> `backend` (uvicorn, no published ports, healthcheck on `/health`) -> `caddy` (80/443/udp443; single image: node build of `dist` + Caddyfile on `caddy:2-alpine`, build context = repo root).
- Caddy: `{$DOMAIN}` with automatic Let's Encrypt; zstd/gzip; HSTS, CSP (`img-src https:` for org logo/banner), X-Frame-Options, etc.; `/api/*` and `/health` -> `backend:8000` (the Telegram webhook is `POST /api/v1/webhooks/telegram`, covered by `/api/*`); `/docs`, `/redoc`, `/openapi.json` -> 404; `/assets/*` cached 1y immutable; everything else SPA fallback to `index.html` (no-cache).
- Compose sets itself from `DOMAIN`: `APP_ENV=prod`, `TELEGRAM_MODE=webhook`, `TELEGRAM_WEBHOOK_BASE_URL`, `ADMIN_BASE_URL`, `CORS_ORIGINS`, `TRUST_PROXY=true`. Required in `.env`: `DOMAIN`, `POSTGRES_PASSWORD`, `JWT_SECRET` (>=32), `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`. `.env.prod.example` sets `COMPOSE_FILE=docker-compose.prod.yml`.
- Verified locally (Docker 29): `docker compose config` (also fails with a clear message on missing required vars), `docker compose build` for both images, `caddy validate` + `caddy fmt --diff` clean in the built image, `/srv` contains dist, backend prod settings reject a missing `JWT_SECRET`. NOT verified: full-stack smoke run (deliberately skipped: ports 80/443 on the work laptop), real Let's Encrypt issuance, live Telegram webhook delivery, behavior on a real VPS.
- Known limits: rate limiter is in-process memory (single backend replica only); caddy image runs as root (default caddy image).
5. Commit the uncommitted work (Stage 1 + Stage 2 files) when the user asks.

Start of next session: read this file, run `npm test` / `npm run typecheck` in `frontend/` to confirm the baseline (90 tests), then continue with item 1.
