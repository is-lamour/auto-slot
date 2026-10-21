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
  // свой номер: admin.spec уже создаёт две записи на 701 123 45 67, а лимит — 2 активные записи на номер
  await phone.pressSequentially("7055550101");
  await expect(phone).toHaveValue("705 555 01 01");
  await page.getByLabel("Автомобиль").fill("Toyota Camry");
  await page.getByLabel("Госномер").fill("123ABC02");

  // 4. Согласие на обработку данных (без него запись не уходит) → экран «Вы записаны» (запись лежит в localStorage устройства)
  await page.getByRole("button", { name: "Записаться", exact: true }).click();
  await expect(page.getByText("Отметьте согласие, чтобы записаться")).toBeVisible();
  await page.getByRole("checkbox", { name: /персональных данных/ }).check();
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

  // 6. «В календарь» открывает меню: Google (прямая ссылка) и .ics. Эмулируется телефон (Android): без Web Share API
  //    с файлами .ics скачивается (с ним открылся бы системный лист, который Playwright не видит)
  await page.evaluate(() => {
    Object.defineProperty(navigator, "canShare", { value: undefined, configurable: true });
    Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
  });
  await page.getByRole("button", { name: "В календарь" }).click();
  const google = page.getByRole("menuitem", { name: "Google Календарь" });
  await expect(google).toHaveAttribute("href", /^https:\/\/calendar\.google\.com\/calendar\/render\?action=TEMPLATE&text=/);
  await expect(page.getByRole("menuitem", { name: "Календарь телефона" })).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "Календарь телефона" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("zapis-na-sto.ics");
  await expect(page.getByRole("menu")).toHaveCount(0);

  // 7. Шапка: кнопка звонка из ряда контактов
  await expect(page.getByRole("navigation", { name: "Контакты" }).getByRole("link", { name: /Позвонить/ })).toBeVisible();

  await page.screenshot({ path: SCREENSHOT, fullPage: true });
});
