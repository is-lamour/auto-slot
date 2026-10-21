import { glideClick, glideTo } from "./support/cursor";
import { expect, test } from "./support/fixtures";
import { beat } from "./support/pace";

/* Ролик «владелец СТО с телефона» (проект phone-admin, 390×844): услуги и цены, посты, график, команда с ролями,
   история и выгрузка в Excel. Ничего не сохраняет, кроме самой выгрузки. */

test("владелец: услуги, посты, график, команда, история и выгрузка в Excel", async ({ page }) => {
  const nav = page.getByRole("navigation", { name: "Разделы" });

  await page.goto("/admin/services");
  await expect(page.getByRole("heading", { name: "Услуги" })).toBeVisible();
  await beat(page, 1400);
  await glideTo(page, page.getByText("Переобувка R16–R17"));
  await beat(page, 900);

  await glideClick(page, nav.getByRole("link", { name: "Посты" }));
  await expect(page.getByRole("heading", { name: "Посты и подъёмники" })).toBeVisible();
  await beat(page, 1300);

  await glideClick(page, nav.getByRole("link", { name: "График" }));
  await expect(page.getByRole("heading", { name: "График работы" })).toBeVisible();
  await beat(page, 1300);

  await glideClick(page, nav.getByRole("link", { name: "Команда" }));
  await expect(page.getByText("Демо-мастер")).toBeVisible();
  await beat(page, 1600);

  await glideClick(page, nav.getByRole("link", { name: "Записи" }));
  await glideClick(page, page.getByRole("link", { name: "История" }));
  await expect(page.getByRole("heading", { name: /История/ })).toBeVisible();
  await beat(page, 900);

  await glideClick(page, page.getByRole("button", { name: "Скачать Excel" }));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await beat(page, 1200);
  const download = page.waitForEvent("download");
  await glideClick(page, dialog.getByRole("button", { name: "Скачать", exact: true }));
  await download;
  await beat(page, 2000); // тост «готово»
});
