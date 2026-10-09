import { expect, test, type Page } from "@playwright/test";
import { E2E_SUPERADMIN_KEY } from "../../playwright.config";

/* Таблица СТО в панели суперадмина на разной ширине: действия не обрезаются, страница не уезжает вбок,
   колонка действий остаётся на виду при прокрутке таблицы, меню «•••» целиком в экране. */

const SIZES = [
  { name: "телефон", width: 390, height: 844 },
  { name: "планшет", width: 768, height: 1024 },
  { name: "узкий ноутбук", width: 1024, height: 768 },
  { name: "монитор", width: 1366, height: 768 },
];

async function signIn(page: Page) {
  await page.goto("/superadmin/login");
  await page.getByLabel("Ключ суперадмина").fill(E2E_SUPERADMIN_KEY);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page.getByText(/Всего СТО:/)).toBeVisible();
}

const noPageScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test("суперадмин: таблица СТО без обрезки на 390 / 768 / 1024 / 1366 px", async ({ page }) => {
  await signIn(page);
  const name = (await page.locator("tbody tr").first().locator("td").first().innerText()).split("\n")[0].trim();

  for (const size of SIZES) {
    await test.step(`${size.name}, ${size.width}px`, async () => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.reload();
      await expect(page.getByText(/Всего СТО:/)).toBeVisible();
      expect(await noPageScroll(page), "страница не должна уезжать вбок").toBe(true);

      const row = page.locator("tbody tr").first();
      const enter = row.getByRole("button", { name: /Войти в панель/ });
      const edit = row.getByRole("button", { name: /Редактировать/ });
      const more = row.getByRole("button", { name: `Действия: ${name}` });
      await expect(enter).toBeVisible();
      await expect(more).toBeVisible();

      // Все кнопки действий целиком внутри окна, а не за правым краем
      for (const b of [enter, edit, more]) {
        const box = (await b.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(size.width + 0.5);
      }

      // Широкая таблица прокручивается внутри обёртки; липкая колонка остаётся на виду
      const wrap = page.locator("table").locator("xpath=..");
      const scrollable = await wrap.evaluate((el) => el.scrollWidth > el.clientWidth);
      if (size.width >= 768 && scrollable) {
        await wrap.evaluate((el) => el.scrollTo({ left: 0, behavior: "instant" }));
        const wrapBox = (await wrap.boundingBox())!;
        const moreBox = (await more.boundingBox())!;
        expect(moreBox.x + moreBox.width).toBeLessThanOrEqual(wrapBox.x + wrapBox.width + 0.5);
        await wrap.evaluate((el) => el.scrollTo({ left: el.scrollWidth, behavior: "instant" }));
        await expect(more).toBeVisible();
      }
      expect(await noPageScroll(page)).toBe(true);

      // Меню «•••»: открывается целиком в окне, пункты доступны
      await more.click();
      const menu = page.getByRole("menu");
      await expect(menu).toBeVisible();
      const m = (await menu.boundingBox())!;
      expect(m.x).toBeGreaterThanOrEqual(0);
      expect(m.x + m.width).toBeLessThanOrEqual(size.width + 0.5);
      expect(m.y).toBeGreaterThanOrEqual(0);
      expect(m.y + m.height).toBeLessThanOrEqual(size.height + 0.5);
      await expect(menu.getByRole("menuitem", { name: /Ссылки привязки/ })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: /Удалить СТО/ })).toBeVisible();
      if (size.width === 390 || size.width === 768 || size.width === 1366) {
        await page.screenshot({ path: `tests/e2e/screenshots/superadmin-table-${size.width}.png` });
      }
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    });
  }
});

test("суперадмин: пункт меню открывает окно, а вкладка «Сети» не выходит за экран на 390 px", async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const row = page.locator("tbody tr").first();
  const name = (await row.locator("td").first().innerText()).split("\n")[0].trim();

  await row.getByRole("button", { name: `Действия: ${name}` }).click();
  await page.getByRole("menuitem", { name: /Ссылки привязки/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Закрыть" }).first().click();

  await page.getByRole("tab", { name: /Сети/ }).click();
  await page.getByRole("button", { name: "Новая сеть" }).click();
  const form = page.getByRole("dialog", { name: "Новая сеть" });
  await form.getByLabel("Название сети").fill("Сеть для вёрстки");
  await form.getByRole("button", { name: "Создать сеть" }).click();
  // после создания открывается карточка сети: ждём именно её, а не закрываем форму на лету
  const detail = page.getByRole("dialog", { name: "Сеть: Сеть для вёрстки" });
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "Закрыть" }).first().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const item = page.getByRole("listitem").filter({ hasText: "Сеть для вёрстки" });
  await expect(item.getByRole("button", { name: /Открыть сеть/ })).toBeVisible();
  const more = item.getByRole("button", { name: "Действия: Сеть для вёрстки" });
  await expect(more).toBeVisible();
  expect(await noPageScroll(page)).toBe(true);
  for (const b of [item.getByRole("button", { name: /Открыть сеть/ }), more]) {
    const box = (await b.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390.5);
  }
  await page.screenshot({ path: "tests/e2e/screenshots/superadmin-companies-390.png" });

  // чистим за собой: пустая сеть удаляется из меню
  await more.click();
  await page.getByRole("menuitem", { name: /Удалить сеть/ }).click();
  const del = page.getByRole("dialog", { name: /Удалить сеть/ });
  await del.getByLabel(/Введите название/).fill("Сеть для вёрстки");
  await del.getByRole("button", { name: "Удалить сеть", exact: true }).click();
  await expect(page.locator('[aria-live="polite"]').getByText("Сеть «Сеть для вёрстки» удалена")).toBeVisible();
});
