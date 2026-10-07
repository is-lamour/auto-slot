# AutoSlot KZ — Architecture & Current State Snapshot

## 1. Product Summary
SaaS online-booking platform for auto services (car repair, oil change, tire fitting) in Kazakhstan.
- Architecture: Multi-tenant (Single Tenant Booking Widget flow via `/b/{slug}`, Admin Panel via `/admin`).
- Stack: FastAPI (Python 3.11+), PostgreSQL 16 (SQLAlchemy 2.0 async, Alembic), aiogram 3.x, React (Vite, TS, Tailwind CSS).
- Testing Environment:
  - Backend: Docker PG on port 15432 (`autoslot-test-pg`). 251 tests passing (after the pre-launch hardening, see section 8).
  - Frontend: 126 tests passing (vitest), `tsc --noEmit` clean, `npm run build` succeeds.
  - **E2E (Playwright, mobile Chromium 390x844):** `cd frontend; npm run e2e` (= `npx playwright test`). 3 tests pass in ~22s: `tests/e2e/booking.spec.ts` (driver flow -> ticket `/b/nomad-auto/t/<token>`, reached via the "Посмотреть талон" banner because the widget stays on `/b/:slug` after booking) and `tests/e2e/admin.spec.ts` (master grid + Quick Booking) and `tests/e2e/branding.spec.ts` (real file upload of logo/banner resized in Chromium, client sees them, address -> maps menu). One command starts everything via `webServer`: backend on :8100 and vite on :5183, own DB `autoslot_e2e` on the test Postgres (:15432, container `autoslot-test-pg` must be running), recreated every run by `backend/app/scripts/e2e_prepare.py` (migrations, seed, `telegram_chat_id`, real JWT -> `tests/e2e/.auth/admin.json` storageState). The script refuses to drop any DB not ending in `_e2e`. Screenshots `tests/e2e/screenshots/{ticket,admin,branding}.png`, reports and `.auth` are git-ignored (`.gitkeep` kept). vitest excludes `tests/e2e`.

## 2. Implemented Backend Core
- **Database Concurrency & Integrity:**
  - Double-booking prevented at DB level: `EXCLUDE USING gist (work_bay_id WITH =, tstzrange(start_time, end_time) WITH &&) WHERE (status IN ('pending', 'confirmed'))`.
  - Race condition prevention on work-bay deactivation vs booking: `FOR SHARE` on booking creation, `FOR UPDATE` on bay deactivation.
  - Multi-tenant isolation: Full scoping by `organization_id`; foreign resources return `404 Not Found`.
- **Time & Scheduling:**
  - DB stores UTC (`timestamptz`), slots computed in `organization.timezone` (default Asia/Almaty UTC+5). Timezone is editable (PATCH `/admin/organization`) from a closed list `ALLOWED_TIMEZONES` (Almaty, Qyzylorda, Aqtau, Aqtobe, Atyrau, Oral, Tashkent, Bishkek); a change returns `409 conflict` while active future bookings exist (schedule is wall-clock, bookings are UTC).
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
- **Client tickets:** page `/b/:slug/t/:token` (`pages/client/TicketPage.tsx`) — status, copy link, two-step cancel. `Success` component is shared by "just booked" and the ticket page. Tickets are kept per slug in `localStorage` (`autoslot:tickets:{slug}`, `lib/tickets.ts`); `TicketBanner` on the service step shows "У вас есть запись …" for upcoming ones; with several, "и ещё N" + button "Все записи (N)" opens `TicketsSheet` (Modal) listing every active ticket, each linking to its own `/b/:slug/t/:token`; closed tickets are pruned when the ticket page loads.
  - "Позже" date-strip button verified in headless Chrome at 390 and 1280 px: not cropped (trailing spacer works).
- **Admin Panel (`/admin`, Stage 1 done):**
  - Files: `api/admin.ts` (Bearer client, 401 → `clearToken()`), `lib/adminSession.ts` (localStorage JWT + subscribe, syncs across tabs), `lib/adminStrings.ts` (`ta` strings), `pages/admin/{AdminLayout,AuthPage,LoginPage,BookingsPage}.tsx`, `components/admin/{BookingCard,DayNav,QuickBookingSheet,StatusBadge}.tsx`, tests in `src/test/admin.test.tsx`.
  - **Auth (`/admin/auth?token=`, `/admin/login`):** magic-link exchange via `POST /admin/auth/verify-magic-link`. One token = one request (module-level in-flight map, protects against the StrictMode double effect burning the single-use token). `/admin/login` only explains `/login` in the bot (no password). `AdminLayout` checks `GET /admin/auth/me`; no token or 401 → redirect to `/admin/login` (with "session expired" note if there was a token). Network/5xx errors show "Повторить", they do not log out. `useAdminOrg()` gives the org inside the layout.
  - **Bookings (`/admin`, `/admin/bookings` redirects here):** one day at a time (`?d=YYYY-MM-DD`, default today in org timezone), `DayNav` (arrows, Сегодня, Завтра, date picker). Grouped by active work bays (empty bay = "Свободно"; archived bay shown only if it has bookings), sorted by time. Actions: pending → Подтвердить / Отклонить; confirmed → Завершить / Отменить. Reject/cancel need inline confirmation. `409 invalid_transition` → "Статус уже изменился" + silent reload of the same day (no skeleton flash). Cancelled/rejected hidden behind a toggle. Stale responses are discarded when switching days quickly.
  - **Quick Booking (`QuickBookingSheet`):** FAB "+ Запись", bottom sheet on mobile. Fields: service (active only), bay (default "any free"), date, time (`<input type=time>`, suggested next half hour — there is NO admin slots endpoint, so conflicts are caught by the backend), name, phone (+7, 10 digits), car, KZ plate, comment. `POST /admin/bookings/quick`; `409 slot_unavailable` stays in the form with a message; 422 field errors map back to fields. Creating on another day jumps to that day.
- **Admin management (Stage 2 done):** nav strip `AdminNav` in `AdminLayout`; pages `ServicesPage`, `BaysPage` (reorder renumbers sort_order 1..n; 409 -> inline message), `SchedulePage` (`lib/schedule.ts`: day = hours + breaks <-> API windows; exceptions add/delete), `SettingsPage` (profile + timezone select + auto-confirm switch + pending timeout/action (shown only when auto-confirm is off) + theme + logo/banner upload + live preview). Shared: `Modal`, `ResourceGate`, `ServiceForm`, `lib/useResource.ts`. `request()` handles 204. Tests: `src/test/admin-manage.test.tsx` (19). Not covered in UI: slot_step and lead time (API supports them). After a timezone change the admin header/"today" use the old zone until the page is reloaded (a hint is shown).
  - **Branding (done):** logo/banner are uploaded as files, not links: `lib/image.ts` resizes in the browser (logo fit 256x256 PNG, banner cover-crop 1200x400 WebP/JPEG, <= 380 KB) and the API stores a data-URL (`organizations.logo_url/banner_url` are `Text`, migration 0005; backend accepts png/jpeg/webp data-URL <= 400 KB with magic-bytes check, no SVG, or a legacy https link). Public `GET /public/{slug}` therefore carries the images inline (known cost; move to files/bytea endpoint if payload becomes a problem). Defaults are generated inline: `OrgBranding.tsx` (brand-colour gradient banner with a car, circle with the first letter as logo). The banner is now shown at the top of the booking page and the ticket (`OrgHeader`).
  - **Maps:** the address in `OrgHeader` and in the ticket's "Где" row is a button (`AddressLink`) opening a menu: 2ГИС / Яндекс Карты / Google Maps (https search links by "address, city", `lib/maps.ts`).
  - **Defaults:** `organizations.auto_confirm` now defaults to `true` for NEW orgs (existing orgs keep their value).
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

## 6. Session summary and next steps (updated 2026-10-07)

**Check status (all green at last run):** backend pytest 251 passed; frontend vitest 126 passed (frontend untouched by the hardening, not re-run), `tsc --noEmit` clean, `npm run build` ok; Playwright E2E 3 passed (~23s). The two formerly flaky concurrency tests (`test_concurrency.py::test_parallel_overlapping_but_different_start_times`, `test_admin_bookings.py::test_quick_booking_parallel_never_double_books`) were Postgres deadlocks, fixed in section 8.

**Session 2026-10-07 results (committed: `feat: contacts, calendar menu, history tab, schedule bot menu, simplified timezones`; baseline: backend pytest 238, vitest 126, E2E 3):**
- Timezones: `ALLOWED_TIMEZONES` = Asia/Almaty ("Казахстан — UTC+5", default), Asia/Tashkent, Asia/Bishkek, Europe/Moscow ("Москва, Минск"), Asia/Baku; mirrored in `frontend/src/lib/timezones.ts`. Migration 0006 moves Qyzylorda/Aqtau/Aqtobe/Atyrau/Oral to Asia/Almaty (same UTC+5, bookings are UTC so nothing shifts).
- Org contacts (migration 0006): `extra_phone` (+7, same normalizer), `whatsapp` (digits only, 8–15, -> `wa.me/<digits>`), `instagram` (username, accepts `@` / instagram.com URL), `website` (http(s) only, `https://` auto-added). Empty string/null clears. Exposed in admin `GET/PATCH /admin/organization` and public `GET /public/{slug}`. Settings block "Контакты и соцсети"; `OrgHeader` shows an icon row (`ContactIcons`, `lib/contacts.ts` re-checks values before building hrefs).
- Ticket "В календарь" is a menu (`CalendarMenu`): Google Calendar TEMPLATE link (`lib/calendar.ts`, UTC dates) or `.ics` download.
- Admin history: tabs "По дням / История" (`BookingsTabs`), route `/admin/history` (`HistoryPage`): last 30 days of completed/cancelled/rejected (backend `status` filter), grouped by day, status filter chips, visit counter.
- Bot: `/login` sends the link in `<code>` (no `protect_content`, so it can be copied); inline button "Войти в админку" only when `ADMIN_BASE_URL` is public https (Telegram rejects localhost buttons with BUTTON_URL_INVALID). Persistent reply keyboard `[🔑 Вход в админку] [📅 Расписание]` (private chats of linked orgs only). `/schedule` (menu) / "📅 Расписание" -> inline [Сегодня] [Завтра] edits the same message (`ScheduleCb`, org taken from the chat of the callback). `/today` and the old "📅 Записи на сегодня" button still work. `/start` for an already linked chat reports the binding. Commands registered at startup via `set_my_commands` (failure only logged).
- Windows gotchas on this laptop: run python scripts with `PYTHONUTF8=1` (cp1251 console breaks seed/e2e output on "→"); `.env` is read relative to cwd, so run seed/uvicorn from the repo root with `PYTHONPATH=backend`; never write Cyrillic through python heredocs (use Write/Edit).

**Latest features (all committed):**
- Client: `TicketsSheet` (all active tickets, each links to its own `/b/:slug/t/:token`); address is a button with a 2ГИС / Яндекс Карты / Google Maps menu (header and ticket); banner shown on top of the booking page and ticket; generated default logo (letter in a circle) and banner (brand gradient + car).
- Admin settings: logo/banner uploaded as files (browser resize, data-URL in DB, migration 0005); auto-confirm switch (default `true` for NEW orgs; pending timeout/action only when off); timezone select from a closed list, `409 conflict` while active future bookings exist.
- Docs: `SYSTEM_CONTEXT.md`, `README.md`, `DEPLOY.md` updated.

**Production readiness:** `Caddyfile`, `docker-compose.prod.yml`, `frontend/Dockerfile`, `.env.prod.example`, `DEPLOY.md` are ready and validated locally (compose config, image builds, `caddy validate`). NOT verified: full-stack run, real Let's Encrypt certificate, live Telegram webhook, a real VPS (see section 7).

**Known limits / decisions:** no roles in admin (access = whoever owns the bound private bot chat; `/login` private-chat only; binding a group would let members press confirm buttons but nobody could open the admin); posts = capacity (no staff assignment); rate limiter is in-process (one backend replica); after a timezone change the admin header/"today" use the old zone until reload; images travel inline in `GET /public/{slug}`; slot_step and min_lead have no UI; mobile layout and map/gallery behaviour not tried on a real phone.

**Next steps:**
0. Not yet done before deploy: buy the VPS (plan: Hoster.kz / PS.kz, Almaty, 2 vCPU / 2 GB / 30–40 GB, Ubuntu 24.04, SSH key; the frontend image builds on the server, 1 GB can OOM), register a `.kz` domain and point an A record to the IP, create the PRODUCTION bot (the demo bot `autoslot_demo_test_bot` is used only locally; its token was pasted into a chat, so `/revoke` it in BotFather and never reuse it). Mode: the user runs the commands over SSH, the assistant guides and reads logs. Local polling smoke test of the bot works (seed org `nomad-auto`, `/start`, `/login`, `/schedule`).
1. Deploy to a VPS following `DEPLOY.md` (needs: server IP + SSH, domain with an A record, BotFather token/username). Secrets go straight into the server `.env`, never into chat.
2. Live smoke test with the real domain and bot: `/health`, `/docs` -> 404, `getWebhookInfo`, `/b/<slug>`, `/login` -> admin, test booking from a phone, Telegram card with confirm buttons, 2ГИС/Яндекс links on a phone, logo/banner upload from the phone gallery.
3. Then: monitoring/backups cron in place, CI, onboarding of the first STO, optional staff roles / separate access for employees.

Start of next session: read this file, run `npm test` and `npm run typecheck` in `frontend/` (126 tests) and, with Docker running, backend pytest and `npx playwright test` to confirm the baseline, then continue with step 1.

## 8. Pre-production audit and hardening (2026-10-07)
**Status:** backend pytest **251** (new file `tests/test_prelaunch_hardening.py`, +13), frontend vitest **126**, Playwright E2E **3**. Audit findings are labelled C = critical, H = high, M = medium. Items 1–8 of the "before the VPS" list are done; item 9 (external uptime monitoring) is set up after the server is live.

**Audit verdict (before the fixes):** data integrity and auth were sound (EXCLUDE constraint, single-use hashed magic link, org-scoped admin, 404 for foreign resources, no IDOR/phone leaks in the public API). Launch blockers were availability and operations: C1 no request-body limit, C2 org images (up to ~0.5 MB each, inline data-URL) loaded with every booking row (a 450-booking history page = ~180 MB from PG), H1 booking spam, H2/H3/M2 Telegram failures, H4 unbounded Docker logs, H5 weak backups, M1 deadlocks, M4 unpinned dependencies.
- **Flaky concurrency tests — root cause fixed.** They were Postgres deadlocks (SQLSTATE 40P01) while checking `ex_bookings_no_overlap` on simultaneous inserts, surfacing as 500. Now booking creation locks the org's active bays `FOR NO KEY UPDATE` (was `FOR SHARE`) in `_day_context` / `create_manual_booking`, so creations per org are serialized; `is_bay_conflict` treats 23P01 and 40P01 inside the savepoint as "bay taken" -> `409 slot_unavailable`. 30 consecutive runs of the concurrency tests: 0 failures, 0 new deadlocks in the PG log.
- **Images out of booking queries.** `Organization.logo_url/banner_url` are `deferred`; they are loaded explicitly via `organization_service.load_images` only in `GET /public/{slug}`, `GET/PATCH /admin/organization`. Any new code that reads them must call `load_images` first (async session has no lazy load -> `MissingGreenlet`).
- **Telegram reliability.** Migration `0007`: `bookings.notified_at` (+ index `ix_bookings_org_created`); existing rows get `notified_at = created_at`. `TelegramService` never holds a DB session during a network call; bot request timeout 10 s (`bot/setup.py`). Undelivered notifications (widget bookings, active, chat linked, created 60 s..24 h ago) are re-sent every minute by the expiry worker (`telegram.retry_undelivered`); `TelegramRetryAfter` pauses sending for `retry_after`. Pending timeout counts from `notified_at` (fallback `created_at`); with the bot running an undelivered pending booking does not expire while retries last. Client-cancel notice: 3 in-process attempts. Webhook is set by a background task with retries (`main.ensure_webhook`, 5 -> 60 s) — the bot object exists even while the webhook is not set.
- **Daily limits (no captcha).** Per IP: 15 created bookings/24 h, in memory (`rate_limit.booking_quota`, counts only successful creations, `429`). Per organization: 150 widget bookings/24 h counted in DB, any status (`409 org_daily_limit`, message with the org phone). Manual admin bookings are not limited. Env: `BOOKING_DAILY_LIMIT_PER_IP`, `BOOKING_DAILY_LIMIT_PER_ORG`.
- **Infra.** `Caddyfile`: `request_body max_size 2MB` for `/api/*` (413), JSON access log to stdout with tokens masked (`?token=`, `/t/<token>`, `/bookings/<token>`), Referer not logged. `docker-compose.prod.yml`: `x-logging` (json-file 10m x 5) on every service, uvicorn `--no-access-log`. `scripts/backup.sh` (dump -> size check -> `pg_restore --list` check -> rotate; non-zero exit on failure), `scripts/update.sh` (backup -> pull -> up --build); `DEPLOY.md` sections 6–7 rewritten (rollback, off-site copy, restore drill). `backend/requirements.txt` is now a pinned lock generated from `requirements.in` with pip-compile inside `python:3.12-slim` (tests pass on that exact set on Linux).
- Verified locally: Caddy image smoke test (413 for 3 MB with Content-Length and for chunked 30 MB, masking in the access log, `/docs` 404), `backup.sh` success + failure path on the dev DB, compose config, both image builds. NOT verified: real VPS, real domain/TLS, live Telegram webhook and 429 behaviour.
- **Next step:** buy the VPS and launch to production following `DEPLOY.md` (section 6, step 0 + 1–2 of "Next steps"). On the server: run the restore drill from `DEPLOY.md` once, set up the cron for `scripts/backup.sh` plus an off-server copy, then add external uptime monitoring (item 9 of the audit list). Update later with `bash scripts/update.sh`.
- Still open from the audit (deferred until the first 5 STOs): bind token stored in plaintext / never expires, JWT not revocable, no ETag for `GET /public/{slug}`, schedule changes don't warn about existing bookings, no fetch timeout / ErrorBoundary / idempotency key in the frontend, no external monitoring (set up after the VPS is live).

## 7. Production infrastructure (Stage 3, files prepared; NOT yet run on a real server)
- Files: `docker-compose.prod.yml`, `Caddyfile`, `frontend/Dockerfile`, root `.dockerignore`, `.env.prod.example`, `DEPLOY.md` (Ubuntu VPS step by step, seed, checks, update, `pg_dump` backup + cron + restore).
- Stack: `db` (Postgres 16, no published ports) -> `migrate` (one-shot `alembic upgrade head`) -> `backend` (uvicorn, no published ports, healthcheck on `/health`) -> `caddy` (80/443/udp443; single image: node build of `dist` + Caddyfile on `caddy:2-alpine`, build context = repo root).
- Caddy: `{$DOMAIN}` with automatic Let's Encrypt; zstd/gzip; HSTS, CSP (`img-src https:` for org logo/banner), X-Frame-Options, etc.; `/api/*` and `/health` -> `backend:8000` (the Telegram webhook is `POST /api/v1/webhooks/telegram`, covered by `/api/*`); `/docs`, `/redoc`, `/openapi.json` -> 404; `/assets/*` cached 1y immutable; everything else SPA fallback to `index.html` (no-cache).
- Compose sets itself from `DOMAIN`: `APP_ENV=prod`, `TELEGRAM_MODE=webhook`, `TELEGRAM_WEBHOOK_BASE_URL`, `ADMIN_BASE_URL`, `CORS_ORIGINS`, `TRUST_PROXY=true`. Required in `.env`: `DOMAIN`, `POSTGRES_PASSWORD`, `JWT_SECRET` (>=32), `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`. `.env.prod.example` sets `COMPOSE_FILE=docker-compose.prod.yml`.
- Verified locally (Docker 29): `docker compose config` (also fails with a clear message on missing required vars), `docker compose build` for both images, `caddy validate` + `caddy fmt --diff` clean in the built image, `/srv` contains dist, backend prod settings reject a missing `JWT_SECRET`. NOT verified: full-stack smoke run (deliberately skipped: ports 80/443 on the work laptop), real Let's Encrypt issuance, live Telegram webhook delivery, behavior on a real VPS.
- Known limits: rate limiter is in-process memory (single backend replica only); caddy image runs as root (default caddy image).
