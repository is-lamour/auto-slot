import { defineConfig, devices } from "@playwright/test";
import path from "node:path";

/* E2E живёт на отдельных портах и своей БД (autoslot_e2e на тестовом Postgres :15432): dev-окружение не затрагивается.
   Бэкенд сам готовит БД (e2e_prepare) и пишет storageState мастера — одной командой `npx playwright test`. */
const API_PORT = 8100;
const WEB_PORT = 5183;
const ORIGIN = `http://127.0.0.1:${WEB_PORT}`;
const BACKEND_DIR = path.resolve(import.meta.dirname, "../backend");
export const ADMIN_STATE = path.resolve(import.meta.dirname, "tests/e2e/.auth/admin.json");

const PY = path.join(BACKEND_DIR, ".venv", "Scripts", "python.exe");
const DATABASE_URL = process.env.E2E_DATABASE_URL ?? "postgresql+asyncpg://autoslot:autoslot@127.0.0.1:15432/autoslot_e2e";
const JWT_SECRET = "e2e-only-secret-not-for-production-0123456789";
/** Ключ суперадмина только для E2E-бэкенда (superadmin.spec.ts входит с ним через /superadmin/login). */
export const E2E_SUPERADMIN_KEY = "e2e-only-superadmin-key-not-for-production-0123";

export default defineConfig({
  testDir: "tests/e2e",
  outputDir: "tests/e2e/.results",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { outputFolder: "tests/e2e/.report", open: "never" }]],
  use: {
    baseURL: ORIGIN,
    locale: "ru-RU",
    timezoneId: "Asia/Almaty",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "mobile-chromium",
      use: {
        ...devices["Pixel 7"],
        viewport: { width: 390, height: 844 },
        screen: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: [
    {
      // Сначала чистая БД + сид + JWT, потом API. reuse выключен: иначе подготовка БД будет пропущена.
      command: `"${PY}" -m app.scripts.e2e_prepare "${ADMIN_STATE}" ${ORIGIN} && "${PY}" -m uvicorn app.main:app --host 127.0.0.1 --port ${API_PORT}`,
      cwd: BACKEND_DIR,
      url: `http://127.0.0.1:${API_PORT}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        DATABASE_URL,
        JWT_SECRET,
        SUPERADMIN_API_KEY: E2E_SUPERADMIN_KEY,
        RATE_LIMIT_ENABLED: "false",
        EXPIRY_WORKER_ENABLED: "false",
        TELEGRAM_BOT_TOKEN: "",
        APP_ENV: "dev",
      },
    },
    {
      command: `npx vite --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
      cwd: import.meta.dirname,
      url: ORIGIN,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { VITE_PROXY_TARGET: `http://127.0.0.1:${API_PORT}` },
    },
  ],
});
