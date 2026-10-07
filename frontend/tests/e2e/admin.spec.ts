import { expect, test, type APIRequestContext } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const ADMIN_STATE = path.resolve(import.meta.dirname, ".auth/admin.json");
const SCREENSHOT = path.resolve(import.meta.dirname, "screenshots/admin.png");

// JWT мастера положил e2e_prepare в localStorage (настоящий токен, без моков)
test.use({ storageState: ADMIN_STATE });

const token = (): string => {
  const state = JSON.parse(fs.readFileSync(ADMIN_STATE, "utf8"));
  return state.origins[0].localStorage.find((i: { name: string }) => i.name === "autoslot:admin:token").value;
};

const todayAlmaty = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Almaty" }); // YYYY-MM-DD

/** Запись на сегодня создаём через API: тест не зависит от booking.spec.ts. */
async function seedBooking(request: APIRequestContext, time: string, name: string) {
  const headers = { Authorization: `Bearer ${token()}` };
  const services = await (await request.get("/api/v1/admin/services", { headers })).json();
  const oil = services.find((s: { name: string }) => s.name === "Замена масла и фильтров");
  const res = await request.post("/api/v1/admin/bookings/quick", {
    headers,
    data: {
      service_id: oil.id,
      date: todayAlmaty(),
      time,
      client_name: name,
      client_phone: "+77011234567",
      car_brand_model: "Toyota Camry",
      car_plate: "123ABC02",
    },
  });
  expect(res.status(), await res.text()).toBe(201);
}

test("мастер видит бронь в сетке постов и создаёт быструю запись", async ({ page, request }) => {
  await seedBooking(request, "22:00", "Айдар");

  // 1. Админка открывается без логина, бронь стоит на первом посту
  await page.goto("/admin");
  const bay1 = page.getByRole("region", { name: "Подъемник 1" });
  await expect(bay1.getByRole("article", { name: "22:00 Айдар" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Подъемник 2" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Яма" })).toBeVisible();

  // 2. «+ Запись» → Quick Booking
  await page.getByRole("button", { name: "Запись", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Новая запись" });
  await expect(dialog).toBeVisible();

  const oilValue = await dialog.locator("option", { hasText: "Замена масла и фильтров" }).getAttribute("value");
  await dialog.getByLabel("Услуга").selectOption(oilValue!);
  await dialog.getByLabel("Время").fill("23:00");
  await dialog.getByLabel("Имя клиента").fill("Ислам");
  await dialog.getByLabel("Телефон").pressSequentially("7011234567");
  await dialog.getByLabel("Автомобиль").fill("Toyota Camry");
  await dialog.getByLabel("Госномер").fill("123ABC02");
  await dialog.getByRole("button", { name: /^Записать/ }).click();

  // 3. Шторка закрылась, новая запись в сетке на сегодня
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("article", { name: "23:00 Ислам" })).toBeVisible();
  await expect(page.getByRole("article", { name: "22:00 Айдар" })).toBeVisible();

  await page.screenshot({ path: SCREENSHOT, fullPage: true });
});
