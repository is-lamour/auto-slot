import { expect, test } from "@playwright/test";
import path from "node:path";
import { E2E_SUPERADMIN_KEY } from "../../playwright.config";

const SCREENSHOT = path.resolve(import.meta.dirname, "screenshots/network-team.png");
const AUTH = { Authorization: `Bearer ${E2E_SUPERADMIN_KEY}` };
const PASSWORD = "e2e-password-1";

/* Сеть СТО целиком в настоящем браузере и против настоящего backend:
   суперадмин заводит сеть и филиалы → ссылка владельцу → регистрация и вход по паролю → переключатель филиалов →
   владелец приглашает мастера → мастер видит только «Записи» → увольнение мгновенно закрывает его сессию →
   клиент открывает витрину сети и переходит в нужный филиал. */
test("сеть: инвайт владельцу, филиалы, команда, увольнение мастера и витрина клиента", async ({ page, request, browser, baseURL }) => {
  const created = await request.post("/api/v1/superadmin/companies", { headers: AUTH, data: { name: "Denso Service", slug: "denso-e2e" } });
  expect(created.status()).toBe(201);
  const company = await created.json();
  for (const [slug, name] of [
    ["denso-e2e-north", "Denso Север"],
    ["denso-e2e-south", "Denso Юг"],
  ]) {
    const r = await request.post("/api/v1/superadmin/organizations", {
      headers: AUTH,
      data: { name, slug, phone: "+77011234567", address: "Алматы, ул. Абая, 1", city: "Алматы", company_id: company.id },
    });
    expect(r.status()).toBe(201);
  }
  const invite = await (
    await request.post("/api/v1/superadmin/invites", { headers: AUTH, data: { company_id: company.id, full_name: "Нурлан Сериков" } })
  ).json();
  const tokenOf = (url: string) => new URL(url).searchParams.get("token")!;

  // ── владелец сети принимает приглашение ───────────────────────────────────────────────
  await page.goto(`/invite/accept?token=${tokenOf(invite.invite_url)}`);
  await expect(page.getByText(/Вас приглашают в «Denso Service» в роли «Владелец»/)).toBeVisible();
  await expect(page.getByLabel("Ваше имя")).toHaveValue("Нурлан Сериков");
  await page.getByLabel("Телефон", { exact: true }).fill("7023334455");
  await page.getByLabel("Придумайте пароль").fill(PASSWORD);
  await page.getByRole("checkbox", { name: /персональных данных|дербес деректер/ }).check();
  await page.getByRole("button", { name: "Зарегистрироваться" }).click();
  await expect(page).toHaveURL(/\/admin$/);

  // ссылка одноразовая
  const reuse = await request.post("/api/v1/invites/preview", { data: { token: tokenOf(invite.invite_url) } });
  expect(reuse.status()).toBe(404);

  // ── переключатель филиалов ────────────────────────────────────────────────────────────
  const switcher = page.getByRole("combobox", { name: "Филиал" });
  await expect(switcher).toBeVisible();
  await expect(switcher.locator("option")).toHaveText(["Denso Север", "Denso Юг"]);
  await switcher.selectOption({ label: "Denso Юг" });
  await expect(switcher).toHaveValue(await switcher.locator("option", { hasText: "Denso Юг" }).getAttribute("value") as string);
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Филиал" }).locator("option:checked")).toHaveText("Denso Юг"); // выбор запомнен

  // ── вход по телефону и паролю (после выхода) ──────────────────────────────────────────
  await page.getByRole("button", { name: "Выйти" }).click();
  await expect(page).toHaveURL(/\/admin\/login$/);
  await page.getByLabel("Телефон", { exact: true }).fill("7023334455");
  await page.getByLabel("Пароль").fill("wrong-password");
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(/Неверный телефон или пароль/);
  await page.getByLabel("Пароль").fill(PASSWORD);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);

  // ── владелец приглашает мастера в «Denso Юг» ─────────────────────────────────────────
  await page.getByRole("link", { name: "Команда" }).click();
  await page.getByRole("button", { name: "Пригласить сотрудника" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Филиал").selectOption({ label: "Denso Юг" });
  await dialog.getByRole("button", { name: "Создать ссылку" }).click();
  const masterUrl = (await dialog.locator("code").innerText()).trim();
  await dialog.getByRole("button", { name: "Готово" }).click();
  await expect(page.getByText("Ожидают регистрации")).toBeVisible();

  // ── мастер регистрируется в отдельном браузере ────────────────────────────────────────
  const masterCtx = await browser.newContext({ baseURL });
  const master = await masterCtx.newPage();
  await master.goto(`/invite/accept?token=${tokenOf(masterUrl)}`);
  await expect(master.getByText(/в роли «Мастер»/)).toBeVisible();
  await master.getByLabel("Ваше имя").fill("Руслан Мастер");
  await master.getByLabel("Телефон", { exact: true }).fill("7025556677");
  await master.getByLabel("Придумайте пароль").fill(PASSWORD);
  await master.getByRole("checkbox", { name: /персональных данных|дербес деректер/ }).check();
  await master.getByRole("button", { name: "Зарегистрироваться" }).click();
  await expect(master).toHaveURL(/\/admin$/);
  await expect(master.getByText("Denso Юг")).toBeVisible();
  await expect(master.getByRole("combobox", { name: "Филиал" })).toHaveCount(0); // чужих точек нет
  await expect(master.getByRole("link", { name: "Записи" })).toBeVisible();
  for (const hidden of ["Услуги", "Посты", "График", "Команда", "Настройки"]) {
    await expect(master.getByRole("link", { name: hidden })).toHaveCount(0);
  }
  // и по прямой ссылке закрытый раздел не открывается
  await master.goto("/admin/settings");
  await expect(master).toHaveURL(/\/admin$/);

  // ── увольнение отзывает сессию мастера сразу ──────────────────────────────────────────
  await page.reload();
  await expect(page.getByText("Руслан Мастер")).toBeVisible();
  await page.screenshot({ path: SCREENSHOT, fullPage: true });
  await page.getByRole("button", { name: "Уволить" }).click();
  await page.getByRole("button", { name: "Да" }).click();
  await expect(page.getByText("Уволен", { exact: true })).toBeVisible();

  await master.reload();
  await expect(master).toHaveURL(/\/admin\/login$/);
  await masterCtx.close();

  // ── клиент: витрина сети и переход в филиал ──────────────────────────────────────────
  await page.goto("/b/denso-e2e");
  await expect(page.getByRole("heading", { name: "Denso Service" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Denso Юг/ })).toBeVisible();
  await page.getByRole("link", { name: /Denso Север/ }).click();
  await expect(page).toHaveURL(/\/b\/denso-e2e-north$/);
  await expect(page.getByRole("link", { name: /Другой филиал/ })).toBeVisible();
});
