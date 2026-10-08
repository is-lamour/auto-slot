import { expect, test } from "@playwright/test";
import path from "node:path";

const ADMIN_STATE = path.resolve(import.meta.dirname, ".auth/admin.json");
const SHOTS = path.resolve(import.meta.dirname, "screenshots");

test.use({ storageState: ADMIN_STATE });

test("настройки: смена одной валюты сохраняется (реальный backend), цены у клиента меняют символ", async ({ page }) => {
  const patches: unknown[] = [];
  page.on("request", (r) => {
    if (r.method() === "PATCH" && r.url().endsWith("/admin/organization")) patches.push(r.postDataJSON());
  });

  await page.goto("/admin/settings");
  const currency = page.getByLabel("Валюта цен");
  await expect(currency).toHaveValue("KZT");

  await currency.selectOption("RUB");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("Сохранено", { exact: true })).toBeVisible();
  await expect(page.getByText(/Не сохранено|Проверьте заполненные поля/)).toHaveCount(0);
  expect(patches).toEqual([{ currency: "RUB" }]); // ушла только валюта

  // Значение живёт на сервере: после перезагрузки оно на месте, а клиент видит рубли
  await page.reload();
  await expect(page.getByLabel("Валюта цен")).toHaveValue("RUB");
  await page.goto("/b/nomad-auto");
  await expect(page.getByRole("button", { name: /Замена масла и фильтров/ })).toContainText("₽");

  // Возвращаем тенге: остальные тесты не зависят от порядка запуска
  await page.goto("/admin/settings");
  await page.getByLabel("Валюта цен").selectOption("KZT");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("Сохранено", { exact: true })).toBeVisible();
});

test("настройки: на телефоне нет горизонтальной прокрутки", async ({ page }) => {
  await page.goto("/admin/settings");
  await expect(page.getByLabel("Валюта цен")).toBeVisible();
  const overflow = await page.evaluate(() => {
    // Элементы внутри собственной горизонтальной прокрутки (лента разделов) страницу не расширяют
    const clipped = (el: HTMLElement) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        if (/(auto|scroll|hidden)/.test(getComputedStyle(p).overflowX)) return true;
      }
      return false;
    };
    const wide = [...document.querySelectorAll<HTMLElement>("body *")]
      .filter((el) => el.getBoundingClientRect().right > document.documentElement.clientWidth + 1 && !clipped(el))
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}#${el.id}.${String(el.className).slice(0, 40)} right=${Math.round(el.getBoundingClientRect().right)}`);
    return { scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, wide };
  });
  expect(overflow.scrollWidth, JSON.stringify(overflow)).toBeLessThanOrEqual(overflow.clientWidth);
});

test("настройки: ошибка сервера подсвечивает поле и называет блок", async ({ page }) => {
  await page.route("**/api/v1/admin/organization", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    await route.fulfill({
      status: 422,
      contentType: "application/json",
      body: JSON.stringify({
        detail: [
          { loc: ["body", "phone"], msg: "Value error, Укажите номер в международном формате, например +7 701 123 45 67" },
          { loc: ["body", "whatsapp"], msg: "Value error, Укажите номер WhatsApp в международном формате" },
        ],
      }),
    });
  });

  await page.goto("/admin/settings");
  const phone = page.getByLabel("Телефон", { exact: true });
  await phone.fill("701 123 45 68");
  await page.getByRole("button", { name: "Сохранить" }).click();

  await expect(page.getByText("Не сохранено. Проверьте: Профиль (Телефон); Контакты и соцсети (WhatsApp)")).toBeVisible();
  await expect(phone).toHaveAttribute("aria-invalid", "true");
  await expect(phone).toBeFocused();
  await expect(page.getByLabel("WhatsApp")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("Укажите номер WhatsApp в международном формате")).toBeVisible();

  await page.waitForTimeout(400); // снимок после прокрутки к полю и анимаций
  await page.screenshot({ path: path.join(SHOTS, "settings-errors.png") });
});
