# AutoSlot KZ — Architecture & Current State Snapshot

## 1. Product Summary
SaaS online-booking platform for auto services (car repair, oil change, tire fitting) in Kazakhstan.
- Architecture: Multi-tenant (Single Tenant Booking Widget flow via `/b/{slug}`).
- Stack: FastAPI (Python 3.11+), PostgreSQL 16 (SQLAlchemy 2.0 async, Alembic), aiogram 3.x, React (Vite, TS, Tailwind CSS).
- Testing Environment: Docker PG on port 15432 (`autoslot-test-pg`). Total backend tests: 178 (100% pass).

## 2. Implemented Backend Core
- **Database Concurrency & Integrity:**
  - Double-booking prevented at DB level: `EXCLUDE USING gist (work_bay_id WITH =, tstzrange(start_time, end_time) WITH &&) WHERE (status IN ('pending', 'confirmed'))`.
  - Race condition prevention on work-bay deactivation vs booking: `FOR SHARE` on booking creation, `FOR UPDATE` on bay deactivation.
  - Multi-tenant isolation: Full scoping by `organization_id`; foreign resources return `404 Not Found`.
- **Time & Scheduling:**
  - DB stores UTC (`timestamptz`), slots computed in `organization.timezone` (Asia/Almaty UTC+5).
  - Schedule rules support multiple daily windows (lunch breaks) + `ScheduleException` (day off or one-off shift).
  - Pending reservation timeout auto-handling.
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
  - Localization support (`strings.ts`, ready for Kazakh/Russian). 39 tests passing.
- **Pending Frontend Tasks:**
  - Minor CSS bug: desktop date strip crops the "Позже" button on edge.
  - Admin Panel UI (not implemented yet).

## 4. Work Rules for Next Sessions
- Do NOT re-read or rewrite existing backend business logic without explicit request.
- Keep tests green: always verify with `pytest` against port 15432 after changes.
- Focus on Frontend: React Admin UI, API integration with JWT Bearer, responsive mobile-first views.
- Run backend tests (from `backend/`): `TEST_DATABASE_URL=postgresql+asyncpg://autoslot:autoslot@127.0.0.1:15432/autoslot_test python -m pytest -q`
  (Docker Desktop must be running; if the container is gone: `docker run -d --name autoslot-test-pg -e POSTGRES_USER=autoslot -e POSTGRES_PASSWORD=autoslot -p 127.0.0.1:15432:5432 postgres:16-alpine`).
  Port 5432 on this machine belongs to an unrelated Odoo PostgreSQL — never use it.
