import { defineConfig, devices } from "@playwright/test";
import path from "node:path";
import { standOrigin, webServers } from "./tests/support/servers";

/* E2E живёт на отдельных портах и своей БД (autoslot_e2e на тестовом Postgres :15432): dev-окружение не затрагивается.
   Бэкенд сам готовит БД (e2e_prepare) и пишет storageState мастера — одной командой `npx playwright test`.
   Запуск серверов — tests/support/servers.ts (общий с playwright.video.config.ts). */
const API_PORT = 8100;
const WEB_PORT = 5183;
export const ADMIN_STATE = path.resolve(import.meta.dirname, "tests/e2e/.auth/admin.json");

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
    baseURL: standOrigin(WEB_PORT),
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
  webServer: webServers({
    apiPort: API_PORT,
    webPort: WEB_PORT,
    databaseUrl: DATABASE_URL,
    adminState: ADMIN_STATE,
    jwtSecret: JWT_SECRET,
    superadminKey: E2E_SUPERADMIN_KEY,
  }),
});
