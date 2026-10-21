import fs from "node:fs";
import path from "node:path";
import { glideClick, glideTo } from "./support/cursor";
import { expect, test } from "./support/fixtures";
import { beat, typeSlow } from "./support/pace";

/* Ролик «мастер с телефона» (проект phone-admin, 390×844). В промо идёт после telegram-card: заявку «Айдос, 11:30»
   мастер уже подтвердил, поэтому в админке она «Подтверждена» (её подтверждает ролик desktop-1080; если он не
   запускался — подтверждаем через API до начала съёмки).
   Затем мастер записывает клиента, который позвонил по телефону («+ Запись»). */

const ADMIN_STATE = path.resolve(import.meta.dirname, ".auth/admin.json");
const TODAY = "2026-11-03"; // VIDEO_FIXED_NOW (support/clock.ts)
const CALLER = { name: "Серик", phone: "7017771122", car: "Kia Sportage", time: "17:00" };

const token = (): string => {
  const state = JSON.parse(fs.readFileSync(ADMIN_STATE, "utf8"));
  return state.origins[0].localStorage.find((i: { name: string }) => i.name === "autoslot:admin:token").value;
};

test("мастер: день по постам с телефона, подтверждённая заявка и запись клиента по звонку", async ({ page, request }) => {
  const headers = { Authorization: `Bearer ${token()}` };
  const list = await request.get(`/api/v1/admin/bookings?from_date=${TODAY}&to_date=${TODAY}`, { headers });
  expect(list.status()).toBe(200);
  const aidos = (await list.json()).find((b: { client_name: string }) => b.client_name === "Айдос");
  expect(aidos, "заявка Айдоса из client-booking.video.ts").toBeTruthy();
  if (aidos.status === "pending") {
    const res = await request.patch(`/api/v1/admin/bookings/${aidos.id}/status`, { headers, data: { status: "confirmed" } });
    expect(res.status(), await res.text()).toBe(200);
  }

  await page.goto("/admin");
  await expect(page.getByRole("article", { name: "10:30 Марат С." })).toBeVisible();
  await beat(page, 1500); // день по постам

  const aidosCard = page.getByRole("article", { name: "11:30 Айдос" });
  await expect(aidosCard).toContainText("Подтверждена");
  await glideTo(page, aidosCard);
  await beat(page, 1500);

  // Клиент позвонил: «+ Запись»
  await glideClick(page, page.getByRole("button", { name: "Запись", exact: true }));
  const dialog = page.getByRole("dialog", { name: "Новая запись" });
  await expect(dialog).toBeVisible();
  await beat(page, 500);
  const service = dialog.getByLabel("Услуга");
  await glideClick(page, service);
  const brakes = await dialog.locator("option", { hasText: "Замена тормозных колодок" }).getAttribute("value");
  await service.selectOption(brakes!);
  await beat(page, 400);
  const time = dialog.getByLabel("Время");
  await glideClick(page, time);
  await time.fill(CALLER.time);
  const name = dialog.getByLabel("Имя клиента");
  await glideClick(page, name);
  await typeSlow(name, CALLER.name);
  const phone = dialog.getByLabel("Телефон");
  await glideClick(page, phone);
  await typeSlow(phone, CALLER.phone, 60);
  const car = dialog.getByLabel("Автомобиль");
  await glideClick(page, car);
  await typeSlow(car, CALLER.car, 60);
  await beat(page, 400);
  await glideClick(page, dialog.getByRole("button", { name: /^Записать/ }));

  await expect(dialog).toBeHidden();
  const callerCard = page.getByRole("article", { name: `${CALLER.time} ${CALLER.name}` });
  await expect(callerCard).toBeVisible();
  await glideTo(page, callerCard);
  await beat(page, 2200);
});
