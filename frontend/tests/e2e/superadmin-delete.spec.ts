import { expect, test } from "@playwright/test";
import { E2E_SUPERADMIN_KEY } from "../../playwright.config";

/* Удаление СТО и сети в настоящем браузере на телефоне (390 px): подтверждение вводом названия, тост,
   отсутствие горизонтальной прокрутки, кнопки окна видны целиком. */

const NAME = "Тест на удаление";
const SLUG = "udalit-menya";
const TOAST = '[aria-live="polite"]';

test("суперадмин: создать СТО и удалить его с подтверждением; пустая сеть тоже удаляется", async ({ page, request }) => {
  await page.goto("/superadmin/login");
  await page.getByLabel("Ключ суперадмина").fill(E2E_SUPERADMIN_KEY);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page.getByText(/Всего СТО:/)).toBeVisible();

  // ── создаём СТО
  await page.getByRole("button", { name: "Новое СТО" }).click();
  const create = page.getByRole("dialog", { name: "Новое СТО" });
  await create.getByLabel("Название СТО").fill(NAME);
  await create.getByLabel("Slug (url-имя)").fill(SLUG);
  await create.getByLabel("Телефон").fill("7015554433");
  await create.getByLabel("Адрес").fill("Алматы, ул. Абая, 1");
  await create.getByLabel("Город").fill("Алматы");
  await create.getByRole("button", { name: "Создать СТО" }).click();
  await expect(page.locator(TOAST).getByText(`СТО «${NAME}» создано`)).toBeVisible(); // тост
  await page.getByRole("dialog").getByRole("button", { name: "Закрыть" }).first().click();
  await expect(page.getByRole("button", { name: `Редактировать: ${NAME}` })).toBeVisible();
  expect((await request.get(`/api/v1/public/${SLUG}`)).status()).toBe(200);

  // ── удаляем: опасная зона → подтверждение
  await page.getByRole("button", { name: `Редактировать: ${NAME}` }).click();
  await page.getByRole("button", { name: "Удалить СТО…" }).click();
  const dialog = page.getByRole("dialog", { name: `Удалить СТО «${NAME}»?` });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Записей:")).toBeVisible();

  const confirm = dialog.getByRole("button", { name: "Удалить СТО", exact: true });
  const cancel = dialog.getByRole("button", { name: "Отмена" });
  await expect(confirm).toBeDisabled();

  // телефон: кнопки целиком в видимой области, друг на друга не наезжают, страница не уезжает вбок
  const vp = page.viewportSize()!;
  for (const b of [confirm, cancel]) {
    const box = (await b.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
    expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
  }
  const [cBox, xBox] = [(await confirm.boundingBox())!, (await cancel.boundingBox())!];
  expect(Math.abs(cBox.y - xBox.y) >= xBox.height - 1 || cBox.x + cBox.width <= xBox.x || xBox.x + xBox.width <= cBox.x).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.screenshot({ path: "tests/e2e/screenshots/superadmin-delete-confirm.png" });
  await dialog.getByLabel(/Введите название/).fill(NAME);
  await expect(confirm).toBeEnabled();
  await confirm.click();

  await expect(page.locator(TOAST).getByText(`СТО «${NAME}» удалено`)).toBeVisible();
  await expect(page.getByRole("button", { name: `Редактировать: ${NAME}` })).toHaveCount(0);
  expect((await request.get(`/api/v1/public/${SLUG}`)).status()).toBe(404);
  await page.screenshot({ path: "tests/e2e/screenshots/superadmin-delete.png" });

  // ── сети: с филиалом удалить нельзя, пустую — можно
  await page.getByRole("tab", { name: /Сети/ }).click();
  await page.getByRole("button", { name: "Новая сеть" }).click();
  const companyForm = page.getByRole("dialog", { name: "Новая сеть" });
  await companyForm.getByLabel("Название сети").fill("Сеть на удаление");
  await companyForm.getByRole("button", { name: "Создать сеть" }).click();
  await expect(page.locator(TOAST).getByText("Сеть «Сеть на удаление» создана")).toBeVisible();
  const detail = page.getByRole("dialog", { name: "Сеть: Сеть на удаление" });
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "Закрыть" }).first().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // удаление сети — из меню «•••» строки; а в окне правки та же «Опасная зона»
  await page.getByRole("button", { name: "Действия: Сеть на удаление" }).click();
  await page.getByRole("menuitem", { name: "Редактировать сеть: Сеть на удаление" }).click();
  await page.getByRole("button", { name: "Удалить сеть…" }).click();
  const del = page.getByRole("dialog", { name: "Удалить сеть «Сеть на удаление»?" });
  await del.getByLabel(/Введите название/).fill("Сеть на удаление");
  await del.getByRole("button", { name: "Удалить сеть", exact: true }).click();
  await expect(page.locator(TOAST).getByText("Сеть «Сеть на удаление» удалена")).toBeVisible();
  await expect(page.getByRole("button", { name: "Действия: Сеть на удаление" })).toHaveCount(0);
});
