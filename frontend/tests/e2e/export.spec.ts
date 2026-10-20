import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const ADMIN_STATE = path.resolve(import.meta.dirname, ".auth/admin.json");

// JWT мастера положил e2e_prepare в localStorage (настоящий токен, без моков)
test.use({ storageState: ADMIN_STATE });

const token = (): string => {
  const state = JSON.parse(fs.readFileSync(ADMIN_STATE, "utf8"));
  return state.origins[0].localStorage.find((i: { name: string }) => i.name === "autoslot:admin:token").value;
};

const todayAlmaty = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Almaty" }); // YYYY-MM-DD

test("из истории записей скачивается файл Excel за этот месяц", async ({ page, request }, testInfo) => {
  // Запись на сегодня — через API, чтобы файл точно был не пустым и тест не зависел от других спеков
  const headers = { Authorization: `Bearer ${token()}` };
  const services = await (await request.get("/api/v1/admin/services", { headers })).json();
  const created = await request.post("/api/v1/admin/bookings/quick", {
    headers,
    data: { service_id: services[0].id, date: todayAlmaty(), time: "21:00", client_name: "Выгрузка Тестова" },
  });
  expect(created.status(), await created.text()).toBe(201);

  await page.goto("/admin/history");
  await page.getByRole("button", { name: "Скачать Excel" }).click();
  const dialog = page.getByRole("dialog", { name: "Выгрузка записей в Excel" });
  await expect(dialog.getByRole("button", { name: "Этот месяц" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("checkbox", { name: "Все статусы" })).toBeChecked();

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Скачать", exact: true }).click()]);
  const today = todayAlmaty();
  expect(download.suggestedFilename()).toBe(`autoslot-nomad-auto-${today.slice(0, 7)}-01_${today}.xlsx`);
  const file = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(file);
  const bytes = fs.readFileSync(file);
  expect(bytes.length).toBeGreaterThan(1000);
  expect(bytes.subarray(0, 2).toString("latin1")).toBe("PK"); // XLSX — это ZIP-архив
  await expect(dialog).toBeHidden(); // после скачивания окно закрылось
});

test("период длиннее 93 дней не отправляется на сервер", async ({ page }) => {
  let exportRequests = 0;
  page.on("request", (r) => {
    if (r.url().includes("/admin/bookings/export")) exportRequests += 1;
  });
  await page.goto("/admin/history");
  await page.getByRole("button", { name: "Скачать Excel" }).click();
  const dialog = page.getByRole("dialog", { name: "Выгрузка записей в Excel" });
  await dialog.getByLabel("Начало периода").fill("2026-01-01");
  await dialog.getByLabel("Конец периода").fill("2026-06-30");
  await expect(dialog.getByText("Период не может быть длиннее 93 дней")).toBeVisible();
  await expect(page.getByRole("button", { name: "Скачать", exact: true })).toBeDisabled();
  expect(exportRequests).toBe(0);
});
