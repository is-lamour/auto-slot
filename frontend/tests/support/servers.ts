import type { PlaywrightTestConfig } from "@playwright/test";
import path from "node:path";

/* Тестовый стенд Playwright: бэкенд на своей БД (имя с суффиксом _e2e — e2e_prepare пересоздаёт только такие)
   и Vite с прокси на него. Общий для обычных E2E (playwright.config.ts) и записи видео (playwright.video.config.ts):
   у них разные порты и базы, поэтому оба стенда можно поднять одновременно. */

export interface StandOptions {
  apiPort: number;
  webPort: number;
  databaseUrl: string;
  /** Куда e2e_prepare пишет storageState с JWT мастера */
  adminState: string;
  jwtSecret: string;
  superadminKey: string;
  /** Переменные бэкенда сверх стандартных: профиль сида, остановленные часы */
  backendEnv?: Record<string, string>;
}

const FRONTEND_DIR = path.resolve(import.meta.dirname, "../..");
const BACKEND_DIR = path.resolve(FRONTEND_DIR, "../backend");
const PY = path.join(BACKEND_DIR, ".venv", "Scripts", "python.exe");

export const standOrigin = (webPort: number) => `http://127.0.0.1:${webPort}`;

export function webServers(o: StandOptions): NonNullable<PlaywrightTestConfig["webServer"]> {
  const origin = standOrigin(o.webPort);
  return [
    {
      // Сначала чистая БД + сид + JWT, потом API. reuse выключен: иначе подготовка БД будет пропущена.
      command: `"${PY}" -m app.scripts.e2e_prepare "${o.adminState}" ${origin} && "${PY}" -m uvicorn app.main:app --host 127.0.0.1 --port ${o.apiPort}`,
      cwd: BACKEND_DIR,
      url: `http://127.0.0.1:${o.apiPort}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      // Playwright добавляет эти переменные к окружению своего процесса. Профиль сида и часы задаём явно всегда:
      // DEV_FIXED_NOW или E2E_SEED_PROFILE, случайно оставленные в терминале, не должны менять обычные E2E
      env: {
        DATABASE_URL: o.databaseUrl,
        JWT_SECRET: o.jwtSecret,
        SUPERADMIN_API_KEY: o.superadminKey,
        RATE_LIMIT_ENABLED: "false",
        EXPIRY_WORKER_ENABLED: "false",
        TELEGRAM_BOT_TOKEN: "",
        APP_ENV: "dev",
        E2E_SEED_PROFILE: "default",
        DEV_FIXED_NOW: "",
        ...o.backendEnv,
      },
    },
    {
      command: `npx vite --host 127.0.0.1 --port ${o.webPort} --strictPort`,
      cwd: FRONTEND_DIR,
      url: origin,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { VITE_PROXY_TARGET: `http://127.0.0.1:${o.apiPort}` },
    },
  ];
}
