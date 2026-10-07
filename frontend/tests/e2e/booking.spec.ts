import { expect, test } from "@playwright/test";
import path from "node:path";

const SLUG = "nomad-auto";
const SCREENSHOT = path.resolve(import.meta.dirname, "screenshots/ticket.png");

test("водитель записывается на замену масла и открывает талон", async ({ page }) => {
  // 1. Страница СТО и выбор услуги
  await page.goto(`/b/${SLUG}`);
  await page.getByRole("button", { name: /Замена масла и фильтров/ }).click();

  // 2. Ближайший свободный день выбирается сам (StepTime), берём первое свободное время
  const dayStrip = page.getByRole("group", { name: "Дата визита" });
  await expect(dayStrip.locator('button[aria-pressed="true"]')).toHaveCount(1);
  await page.getByRole("button", { name: /^\d{2}:\d{2}$/ }).first().click();
  await page.getByRole("button", { name: "Далее" }).click();

  // 3. Данные водителя
  await expect(page.getByRole("heading", { name: "Ваши данные" })).toBeVisible();
  await page.getByLabel("Как к вам обращаться").fill("Ислам");
  // «+7» нарисован отдельно от поля — вводим 10 цифр как живой пользователь
  const phone = page.getByLabel("Телефон");
  await phone.pressSequentially("7011234567");
  await expect(phone).toHaveValue("701 123 45 67");
  await page.getByLabel("Автомобиль").fill("Toyota Camry");
  await page.getByLabel("Госномер").fill("123ABC02");

  // 4. Отправка → экран «Вы записаны» (запись лежит в localStorage устройства)
  await page.getByRole("button", { name: "Записаться", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Вы записаны|Заявка отправлена/ })).toBeVisible();
  await expect(page.getByText("Замена масла и фильтров")).toBeVisible();

  // 5. Талон по секретной ссылке: на главной у вернувшегося клиента появляется плашка «Посмотреть талон»
  await page.goto(`/b/${SLUG}`);
  await page.getByRole("link", { name: "Посмотреть талон" }).click();
  await expect(page).toHaveURL(new RegExp(`/b/${SLUG}/t/[\\w-]+$`));

  await expect(page.getByRole("heading", { name: /Вы записаны|Заявка отправлена/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Отменить запись" })).toBeVisible();

  const ticket = page.locator("article");
  await expect(ticket).toContainText("Замена масла и фильтров");
  await expect(ticket).toContainText("Toyota Camry");
  await expect(ticket).toContainText("123 ABC 02");
  await expect(ticket).toContainText("12 000");

  await page.screenshot({ path: SCREENSHOT, fullPage: true });
});
