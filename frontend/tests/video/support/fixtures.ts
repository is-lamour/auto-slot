import { test as base } from "@playwright/test";
import { VIDEO_FIXED_NOW } from "./clock";
import { installCursor } from "./cursor";

/** test для роликов: время в браузере остановлено на VIDEO_FIXED_NOW (тот же момент, что DEV_FIXED_NOW бэкенда),
    курсор нарисован — «палец» на телефоне, стрелка на десктопе. */
export const test = base.extend({
  page: async ({ page }, use, testInfo) => {
    await page.clock.setFixedTime(new Date(VIDEO_FIXED_NOW));
    await installCursor(page, testInfo.project.name.startsWith("phone") ? "touch" : "pointer");
    await use(page);
  },
});

export { expect } from "@playwright/test";
