import { expect, test } from "@playwright/test";
import path from "node:path";
import zlib from "node:zlib";

const ADMIN_STATE = path.resolve(import.meta.dirname, ".auth/admin.json");
const SCREENSHOT = path.resolve(import.meta.dirname, "screenshots/branding.png");

/** Настоящий PNG заданного размера (одноцветный) — без внешних файлов и зависимостей. */
function solidPng(width: number, height: number, [r, g, b]: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8 бит, RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat())]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test.use({ storageState: ADMIN_STATE });

test("мастер загружает логотип и баннер файлами, клиент видит их и меню карт", async ({ page }) => {
  // 1. Стандартные баннер и логотип, пока ничего не загружено
  await page.goto("/b/nomad-auto");
  await expect(page.getByTestId("default-banner")).toBeVisible();
  await expect(page.getByTestId("default-logo")).toHaveText("N");

  // 2. Настройки: файлы большого размера уменьшаются в браузере (3000x1500 → 1200x400, 1000x500 → 256x128)
  await page.goto("/admin/settings");
  await page.getByLabel("Баннер").setInputFiles({ name: "banner.png", mimeType: "image/png", buffer: solidPng(3000, 1500, [20, 90, 200]) });
  await page.getByLabel("Логотип").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: solidPng(1000, 500, [200, 40, 40]) });
  await expect(page.getByAltText("Баннер: предпросмотр")).toBeVisible();
  await expect(page.getByAltText("Логотип: предпросмотр")).toBeVisible();

  const size = async (alt: string) =>
    page.getByAltText(alt).evaluate((img: HTMLImageElement) => ({ w: img.naturalWidth, h: img.naturalHeight, bytes: img.src.length }));
  expect(await size("Баннер: предпросмотр")).toMatchObject({ w: 1200, h: 400 });
  expect(await size("Логотип: предпросмотр")).toMatchObject({ w: 256, h: 128 });
  expect((await size("Баннер: предпросмотр")).bytes).toBeLessThan(400 * 1024 * 1.4); // data-URL ≤ ~400 КБ

  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("Сохранено", { exact: true })).toBeVisible();

  // 3. Клиентская страница: загруженные картинки вместо стандартных
  await page.goto("/b/nomad-auto");
  await expect(page.locator("header img")).toHaveCount(2);
  await expect(page.getByTestId("default-banner")).toHaveCount(0);
  await expect(page.getByTestId("default-logo")).toHaveCount(0);

  // 4. Адрес — кнопка, на телефоне (Android) открывает шторку выбора карт с «Запомнить мой выбор»
  await page.getByRole("button", { name: /Розыбакиева/ }).click();
  const sheet = page.getByRole("dialog", { name: "Открыть адрес в картах" });
  await expect(sheet.getByRole("button", { name: /^(2ГИС|Яндекс Карты|Google Maps)$/ })).toHaveText(["2ГИС", "Яндекс Карты", "Google Maps"]);
  await expect(sheet.getByRole("checkbox", { name: /Запомнить мой выбор/ })).not.toBeChecked();
  await page.screenshot({ path: SCREENSHOT });
});
