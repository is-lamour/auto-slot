import { expect, test } from "@playwright/test";
import path from "node:path";

const ADMIN_STATE = path.resolve(import.meta.dirname, ".auth/admin.json");
const SHOTS = path.resolve(import.meta.dirname, "screenshots");

test.use({ storageState: ADMIN_STATE });

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const todayAlmaty = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Almaty" });

/* Регрессия: на десктопном Chrome клик по «Выбрать дату» ничего не открывал, потому что календарь был невидимым
   <input type="date"> поверх подписи (картинку «Chrome открывает picker только по иконке» нативно не проверить).
   Здесь проверяем то, что видно из автотеста: реальный клик мышью попадает в кнопку, кнопка вызывает showPicker(),
   а выбор даты в поле переключает день. */
test.describe("выбор даты в админке (десктоп)", () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test("клик по «Выбрать дату» открывает календарь, выбранная дата переключает день", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __showPickerCalls: number };
      w.__showPickerCalls = 0;
      HTMLInputElement.prototype.showPicker = function () {
        w.__showPickerCalls += 1;
      };
    });
    await page.goto("/admin");

    const button = page.getByRole("button", { name: "Выбрать дату" });
    await expect(button).toBeVisible();

    // Сверху кнопки лежит именно она (а не прозрачное поле, как раньше)
    const topmost = await button.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return el === hit || el.contains(hit);
    });
    expect(topmost).toBe(true);

    await button.click();
    expect(await page.evaluate(() => (window as unknown as { __showPickerCalls: number }).__showPickerCalls)).toBe(1);

    // Пользователь выбрал дату в календаре -> поле получило значение и сгенерировало change
    const target = addDays(todayAlmaty(), 3);
    await page.getByLabel("Выбрать дату", { exact: true }).fill(target);
    await expect(page).toHaveURL(new RegExp(`[?&]d=${target}`));
    await expect(page.getByRole("heading", { level: 1 })).not.toHaveText(/Сегодня/);
    await expect(page.getByRole("button", { name: "Сегодня" })).toHaveAttribute("aria-pressed", "false");

    await expect(page.getByLabel("Загружаем записи")).toBeHidden(); // снимок после загрузки, без скелетона
    await page.waitForTimeout(400); // и после анимации чипов
    await page.screenshot({ path: path.join(SHOTS, "daynav-desktop.png"), clip: { x: 0, y: 0, width: 1280, height: 520 } });

    // «Сегодня» возвращает на текущий день
    await page.getByRole("button", { name: "Сегодня" }).click();
    await expect(page.getByRole("button", { name: "Сегодня" })).toHaveAttribute("aria-pressed", "true");
  });
});

test("выбор даты на телефоне (390 px)", async ({ page }) => {
  await page.goto("/admin");
  const button = page.getByRole("button", { name: "Выбрать дату" });
  await expect(button).toBeVisible();
  const target = addDays(todayAlmaty(), 5);
  await page.getByLabel("Выбрать дату", { exact: true }).fill(target);
  await expect(page).toHaveURL(new RegExp(`[?&]d=${target}`));
  await expect(page.getByLabel("Загружаем записи")).toBeHidden();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(SHOTS, "daynav-mobile.png"), clip: { x: 0, y: 0, width: 390, height: 520 } });
});
