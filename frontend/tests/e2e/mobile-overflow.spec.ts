import { expect, test, type Page } from "@playwright/test";
import kk from "../../src/locales/kk/client.json" with { type: "json" };
import ru from "../../src/locales/ru/client.json" with { type: "json" };

/* P2-9: экран 360 px (бюджетный Android, iPhone SE). Длинные казахские подписи не должны давать горизонтальную
   прокрутку и выталкивать кнопки за край. Подписи берём из словарей: тест не разъедется с переводом.
   Слаг nomad-auto — сид E2E-базы (backend/app/scripts/e2e_prepare.py). */

const SLUG = "nomad-auto";
const WIDTH = 360;
const DICT = { ru, kk } as const;
type Lang = keyof typeof DICT;
// Свои номера: лимит — 2 активные записи на телефон, а booking.spec и admin.spec заняли свои
const PHONES: Record<Lang, string> = { ru: "7055550303", kk: "7055550404" };

test.use({ viewport: { width: WIDTH, height: 740 }, screen: { width: WIDTH, height: 740 } });

async function expectNoOverflow(page: Page, screen: string) {
  const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect.soft(hasOverflow, `${screen}: горизонтальная прокрутка страницы`).toBe(false);
}

/** Кнопки и ссылки целиком на экране, подписи не обрезаны, кнопки не меньше 24×24 (WCAG 2.2, 2.5.8).
    Пропускаем скрытые и sr-only элементы и всё внутри горизонтальных лент (лента дат листается намеренно). */
async function expectTargetsFit(page: Page, screen: string) {
  const problems = await page.evaluate(() => {
    const vw = window.innerWidth;
    const out: string[] = [];
    const inScroller = (el: Element) => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        const x = getComputedStyle(p).overflowX;
        if (x === "auto" || x === "scroll") return true;
      }
      return false;
    };
    for (const el of document.querySelectorAll<HTMLElement>("button, a[href], [role='button']")) {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (r.width <= 1 || r.height <= 1 || style.visibility === "hidden" || inScroller(el)) continue;
      const name = (el.getAttribute("aria-label") || el.textContent || el.tagName).trim().replace(/\s+/g, " ").slice(0, 50);
      if (r.left < -0.5 || r.right > vw + 0.5) out.push(`«${name}» за краем экрана: ${Math.round(r.left)}…${Math.round(r.right)}`);
      if (el.scrollWidth > el.clientWidth + 1 && style.overflowX === "hidden") out.push(`«${name}» подпись обрезана`);
      const isButton = el.tagName === "BUTTON" || el.getAttribute("role") === "button";
      if (isButton && (r.width < 24 || r.height < 24)) out.push(`«${name}» цель ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
    return out;
  });
  expect.soft(problems, `${screen}: кнопки и ссылки`).toEqual([]);
}

async function checkScreen(page: Page, screen: string) {
  await expectNoOverflow(page, screen);
  await expectTargetsFit(page, screen);
}

/** Главные действия шага — полноразмерные кнопки 44+ px, видимые целиком. */
async function expectPrimaryAction(page: Page, name: string) {
  const button = page.getByRole("button", { name, exact: true });
  await expect(button).toBeVisible();
  const box = (await button.boundingBox())!;
  expect(box.height, `«${name}»: высота`).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(WIDTH);
}

for (const lang of ["kk", "ru"] as const) {
  const t = DICT[lang];

  test(`${lang}: запись (3 шага), экран «записаны» и талон без горизонтальной прокрутки`, async ({ page }) => {
    // 1. Услуга
    await page.goto(`/b/${SLUG}?lang=${lang}`);
    const service = page.getByRole("button", { name: /Замена масла и фильтров/ });
    await expect(service).toBeVisible();
    await checkScreen(page, `${lang} шаг 1 (услуга)`);
    await service.click();

    // 2. Дата и время
    const dayStrip = page.getByRole("group", { name: t.time.dateLabel });
    await expect(dayStrip.locator('button[aria-pressed="true"]')).toHaveCount(1);
    const slot = page.getByRole("button", { name: /^\d{2}:\d{2}$/ }).first();
    await expect(slot).toBeVisible();
    await checkScreen(page, `${lang} шаг 2 (время)`);
    await slot.click();
    await expectPrimaryAction(page, t.next);
    await page.getByRole("button", { name: t.next, exact: true }).click();

    // 3. Контакты
    await expect(page.getByRole("heading", { name: t.titles.details })).toBeVisible();
    await page.getByLabel(t.fields.name.label).fill(lang === "kk" ? "Әлихан" : "Ислам");
    await page.getByLabel(t.fields.phone.label).pressSequentially(PHONES[lang]);
    await page.getByLabel(t.fields.car.label).fill("Toyota Camry");
    await page.getByLabel(t.fields.plate.label).fill("123ABC02");
    await checkScreen(page, `${lang} шаг 3 (контакты)`);
    await expectPrimaryAction(page, t.submit);
    await page.getByRole("checkbox", { name: /персональных данных|дербес деректер/ }).check();
    await page.getByRole("button", { name: t.submit, exact: true }).click();

    // Экран «Вы записаны» / «Заявка отправлена» (Success.tsx)
    const done = new RegExp(`${t.done.confirmedTitle}|${t.done.pendingTitle}`);
    await expect(page.getByRole("heading", { name: done })).toBeVisible();
    await checkScreen(page, `${lang} экран «записаны»`);

    // Талон по секретной ссылке
    await page.goto(`/b/${SLUG}?lang=${lang}`);
    await page.getByRole("link", { name: t.ticket.open }).click();
    await expect(page).toHaveURL(new RegExp(`/b/${SLUG}/t/[\\w-]+`));
    await expect(page.getByRole("heading", { name: done })).toBeVisible();
    await expect(page.getByRole("button", { name: t.calendar.button })).toBeVisible();
    await checkScreen(page, `${lang} талон`);
    await expectPrimaryAction(page, t.ticket.cancel);
  });

  test(`${lang}: лендинг без горизонтальной прокрутки`, async ({ page }) => {
    await page.goto(lang === "kk" ? "/?lang=kk" : "/?lang=ru");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await checkScreen(page, `${lang} лендинг`);
  });

  test(`${lang}: документы (оферта, политика, согласие) без горизонтальной прокрутки`, async ({ page }) => {
    // Длинные строки: ИИК, e-mail, адрес — не должны раздвигать страницу
    for (const path of ["/offer", "/privacy", "/consent"]) {
      await page.goto(`${path}?lang=${lang}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      // Документ действительно на выбранном языке (а не принудительно на русском)
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
      await expect(page.getByRole("article")).toHaveAttribute("lang", lang);
      await checkScreen(page, `${lang} ${path}`);
    }
  });
}

test("шрифт: ₸ и казахские буквы рисует Onest (latin-ext и cyrillic-ext подгружены)", async ({ page }) => {
  await page.goto(`/b/${SLUG}?lang=kk`);
  await expect(page.getByText("₸").first()).toBeVisible();
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((f) => f.family.includes("Onest") && f.status === "loaded").map((f) => f.unicodeRange);
  });
  expect(loaded.some((range) => /U\+20AD-20C0/i.test(range)), "latin-ext (₸)").toBe(true);
  expect(loaded.some((range) => /U\+460-52F|U\+0460-052F/i.test(range)), "cyrillic-ext (ә ғ қ)").toBe(true);
});
