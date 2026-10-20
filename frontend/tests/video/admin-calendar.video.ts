import { glideClick, glideTo } from "./support/cursor";
import { expect, test } from "./support/fixtures";
import { beat } from "./support/pace";

/* Ролик «администратор СТО» (проект desktop-1080, 1920×1080). Идёт после phone: заявка «Айдос, 11:30»
   из клиентского ролика уже в базе. Демо-записи сида — на сегодня и завтра от остановленного момента. */

const NEW_BOOKING = "11:30 Айдос"; // aria-label карточки: время и имя (client-booking.video.ts)

test("администратор: посты на сегодня, завтрашний день, новая заявка клиента и её подтверждение", async ({ page }) => {
  await page.goto("/admin");
  await expect(page.getByRole("article", { name: "10:30 Марат С." })).toBeVisible();
  await beat(page, 2000); // сетка постов на сегодня с демо-записями

  // Календарь: завтра и обратно на сегодня
  await glideClick(page, page.getByRole("button", { name: "Следующий день" }));
  await expect(page.getByRole("article", { name: "09:30 Тимур А." })).toBeVisible();
  await beat(page, 1800);
  await glideClick(page, page.getByRole("button", { name: "Предыдущий день" }));
  await expect(page.getByRole("article", { name: "10:30 Марат С." })).toBeVisible();
  await beat(page, 800);

  // Новая заявка с сайта: карточка с данными клиента и авто
  const card = page.getByRole("article", { name: NEW_BOOKING });
  await expect(card).toContainText("Ждёт подтверждения");
  await expect(card).toContainText("Toyota Land Cruiser Prado");
  await glideTo(page, card);
  await beat(page, 2200);

  // Подтверждение
  await glideClick(page, card.getByRole("button", { name: "Подтвердить", exact: true }));
  await expect(card).toContainText("Подтверждена");
  await beat(page, 3000);
});
