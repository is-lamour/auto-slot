import { expect, test } from "@playwright/test";
import { E2E_SUPERADMIN_KEY } from "../../playwright.config";

/* Вход суперадмина в настоящем браузере: ключ меняется на httpOnly-cookie, JS страницы его не хранит. */

test("суперадмин: без входа — страница входа; ключ даёт cookie-сессию, которая переживает перезагрузку", async ({ page, context }) => {
  await page.goto("/superadmin");
  await expect(page).toHaveURL(/\/superadmin\/login$/);

  const field = page.getByLabel("Ключ суперадмина");
  await expect(field).toHaveAttribute("type", "password");
  await expect(field).toHaveAttribute("autocomplete", "current-password");

  // неверный ключ — остаёмся на входе
  await field.fill("wrong-key");
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(/Неверный ключ/);
  expect((await context.cookies()).find((c) => c.name === "autoslot_sa")).toBeUndefined();

  await field.fill(E2E_SUPERADMIN_KEY);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page).toHaveURL(/\/superadmin$/);
  await expect(page.getByText(/Всего СТО:/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Новое СТО" })).toBeVisible();

  const cookie = (await context.cookies()).find((c) => c.name === "autoslot_sa");
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Strict", path: "/api/v1/superadmin" });
  expect(cookie!.value).not.toContain(E2E_SUPERADMIN_KEY);
  // ключа нет ни в одном хранилище, доступном скриптам страницы
  const stored = await page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }, document.cookie]));
  expect(stored).not.toContain(E2E_SUPERADMIN_KEY);
  expect(stored).not.toContain("autoslot_sa");

  // телефон 390 px: без горизонтальной прокрутки
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.reload();
  await expect(page.getByText(/Всего СТО:/)).toBeVisible();
  await page.goto("/superadmin/login"); // с живой сессией вход сразу ведёт в панель
  await expect(page).toHaveURL(/\/superadmin$/);

  await page.getByRole("button", { name: "Выйти" }).click();
  await expect(page).toHaveURL(/\/superadmin\/login$/);
  expect((await context.cookies()).find((c) => c.name === "autoslot_sa")).toBeUndefined();
  await page.goto("/superadmin");
  await expect(page).toHaveURL(/\/superadmin\/login$/);
});
