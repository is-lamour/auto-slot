import { defineConfig, devices } from "@playwright/test";
import path from "node:path";
import { standOrigin, webServers } from "./tests/support/servers";
import { VIDEO_FIXED_NOW } from "./tests/video/support/clock";

/* Запись демо-роликов: `npm run video` (WebM в tests/video/.results), затем `npm run video:mp4` (MP4 в tests/video/out).
   Свой стенд — порты 8200 / 5193 и БД autoslot_video_e2e — не мешает обычным E2E (8100 / 5183, autoslot_e2e).
   Сид — профиль demo (демо-записи на сегодня и завтра), время остановлено и на сервере, и в браузере
   (tests/video/support/clock.ts). Сценарии не тесты: в обычный `npx playwright test` они не попадают. */
const API_PORT = 8200;
const WEB_PORT = 5193;
const VIDEO_ADMIN_STATE = path.resolve(import.meta.dirname, "tests/video/.auth/admin.json");
const DATABASE_URL =
  process.env.E2E_VIDEO_DATABASE_URL ?? "postgresql+asyncpg://autoslot:autoslot@127.0.0.1:15432/autoslot_video_e2e";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1920, height: 1080 };

export default defineConfig({
  testDir: "tests/video",
  testMatch: "**/*.video.ts",
  outputDir: "tests/video/.results",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 240_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL: standOrigin(WEB_PORT),
    locale: "ru-RU",
    timezoneId: "Asia/Almaty",
    video: { mode: "on", size: DESKTOP },
    launchOptions: { slowMo: 120 },
    trace: "off",
  },
  projects: [
    {
      // Клиент с телефона. Playwright пишет кадр в CSS-пикселях (deviceScaleFactor на видео не влияет): кадр больше
      // экрана — страница в углу на сером поле (проверено пилотом). Поэтому кадр = экран 390×844 один к одному,
      // а `npm run video:mp4` увеличивает его в 2 раза (lanczos)
      name: "phone",
      testMatch: "client-booking.video.ts",
      use: {
        ...devices["Pixel 7"],
        viewport: PHONE,
        isMobile: true,
        hasTouch: true,
        video: { mode: "on", size: PHONE },
      },
    },
    {
      // Мастер и владелец в админке с телефона (для вертикального промо-ролика): видят заявку из ролика phone.
      // После desktop-1080: тот ролик сам подтверждает заявку и ждёт её неподтверждённой
      name: "phone-admin",
      testMatch: ["telegram-card.video.ts", "master-phone.video.ts", "owner-phone.video.ts"],
      dependencies: ["desktop-1080"],
      use: {
        ...devices["Pixel 7"],
        viewport: PHONE,
        isMobile: true,
        hasTouch: true,
        storageState: VIDEO_ADMIN_STATE,
        video: { mode: "on", size: PHONE },
      },
    },
    {
      // Администратор СТО на ноутбуке: видит запись, которую только что сделал клиент в ролике phone
      name: "desktop-1080",
      testMatch: "admin-calendar.video.ts",
      dependencies: ["phone"],
      use: {
        ...devices["Desktop Chrome"],
        viewport: DESKTOP,
        deviceScaleFactor: 1,
        storageState: VIDEO_ADMIN_STATE,
        video: { mode: "on", size: DESKTOP },
      },
    },
  ],
  webServer: webServers({
    apiPort: API_PORT,
    webPort: WEB_PORT,
    databaseUrl: DATABASE_URL,
    adminState: VIDEO_ADMIN_STATE,
    jwtSecret: "video-only-secret-not-for-production-0123456789",
    superadminKey: "video-only-superadmin-key-not-for-production-01",
    backendEnv: { E2E_SEED_PROFILE: "demo", DEV_FIXED_NOW: VIDEO_FIXED_NOW },
  }),
});
