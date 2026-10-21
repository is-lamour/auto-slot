import { glideClick, glideTo } from "./support/cursor";
import { expect, test } from "./support/fixtures";
import { beat, typeSlow } from "./support/pace";

/* Ролик «клиент записывается с телефона» (проект phone, 390×844).
   Демо-СТО «Nomad Auto», время остановлено во вторник в 10:00 (support/clock.ts): свободное время с 10:30.
   Запись, сделанная здесь, появляется в ролике администратора (admin-calendar.video.ts). */

const SLUG = "nomad-auto";
const VIDEO_CLIENT = { name: "Айдос", time: "11:30" };

test("клиент: услуга, время, данные с номером 777 AAA 02, казахский язык, запись и талон", async ({ page }) => {
  await page.goto(`/b/${SLUG}`);
  await expect(page.getByRole("button", { name: /Замена масла и фильтра/ })).toBeVisible();
  await beat(page, 1500); // зритель видит шапку СТО и прайс

  // 1. Услуга
  await glideClick(page, page.getByRole("button", { name: /Замена масла и фильтра/ }));

  // 2. Время: ближайший день выбран сам, берём 11:30
  const dayStrip = page.getByRole("group", { name: "Дата визита" });
  await expect(dayStrip.locator('button[aria-pressed="true"]')).toHaveCount(1);
  await beat(page);
  await glideClick(page, page.getByRole("button", { name: VIDEO_CLIENT.time, exact: true }));
  await beat(page, 500);
  await glideClick(page, page.getByRole("button", { name: "Далее", exact: true }));

  // 3. Данные водителя
  await expect(page.getByRole("heading", { name: "Ваши данные" })).toBeVisible();
  await beat(page, 600);
  const name = page.getByLabel("Как к вам обращаться");
  await glideClick(page, name);
  await typeSlow(name, VIDEO_CLIENT.name);
  const phone = page.getByLabel("Телефон");
  await glideClick(page, phone);
  await typeSlow(phone, "7015550202");
  await expect(phone).toHaveValue("701 555 02 02");
  const car = page.getByLabel("Автомобиль");
  await glideClick(page, car);
  await typeSlow(car, "Toyota Land Cruiser Prado", 60);
  const plate = page.getByLabel("Госномер");
  await glideClick(page, plate);
  await typeSlow(plate, "777AAA02", 140);
  await expect(plate).toHaveValue("777 AAA 02");
  await beat(page, 1200);

  // 4. Казахский: форма переводится на месте, введённое остаётся
  await glideClick(page, page.getByRole("button", { name: "Қазақша" }));
  await beat(page, 1200);
  // Переключатель наверху: возвращаемся к номеру, чтобы было видно — он на месте, подписи уже казахские
  const kkPlate = page.getByLabel("Мемлекеттік нөмір");
  await expect(kkPlate).toHaveValue("777 AAA 02");
  await glideTo(page, kkPlate);
  await beat(page, 1800);

  // 5. Галочка согласия на обработку данных → запись → «Өтінім жіберілді» (СТО подтверждает вручную)
  await glideClick(page, page.getByRole("checkbox", { name: /дербес деректерімді/ }));
  await beat(page, 600);
  await glideClick(page, page.getByRole("button", { name: "Жазылу", exact: true }));
  await expect(page.getByRole("heading", { name: "Өтінім жіберілді" })).toBeVisible();
  await beat(page, 2500);

  // 6. Талон: вернувшийся клиент открывает его с главной страницы СТО
  await page.goto(`/b/${SLUG}`);
  await glideClick(page, page.getByRole("link", { name: "Талонды қарау" }));
  await expect(page).toHaveURL(new RegExp(`/b/${SLUG}/t/[\\w-]+$`));
  const ticket = page.locator("article");
  await expect(ticket).toContainText("777 AAA 02");
  await beat(page, 3000); // финальный кадр: талон на казахском без пальца поверх текста
});
