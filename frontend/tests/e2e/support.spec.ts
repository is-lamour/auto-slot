import { expect, test } from "@playwright/test";
import { E2E_SUPERADMIN_KEY } from "../../playwright.config";

const AUTH = { Authorization: `Bearer ${E2E_SUPERADMIN_KEY}` };
const PASSWORD = "e2e-password-1";
const PHONE = "+77011234567";
const MASKED = "+770••••••67";
const tokenOf = (url: string) => new URL(url).searchParams.get("token")!;
const todayAlmaty = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Almaty" });

/* Режим поддержки, права и скрытие телефонов в настоящем браузере:
   суперадмин видит статус владельца → владелец входит → суперадмин заходит «как владелец» в соседней вкладке и
   обычный вход владельца остаётся нетронутым → мастер с минимальными правами не видит номер клиента →
   владелец выдаёт право, и оно действует сразу → сброс доступа: владелец задаёт новый пароль по ссылке. */
test("поддержка во вкладке не затирает вход владельца; права и телефоны; сброс доступа", async ({ page, context, request, browser, baseURL }) => {
  const company = await (await request.post("/api/v1/superadmin/companies", { headers: AUTH, data: { name: "Kaspi Auto", slug: "kaspi-e2e" } })).json();
  const org = await (
    await request.post("/api/v1/superadmin/organizations", {
      headers: AUTH,
      data: { name: "Kaspi Центр", slug: "kaspi-e2e-1", phone: PHONE, address: "Алматы, ул. Абая, 1", city: "Алматы", company_id: company.id },
    })
  ).json();
  const ownerStatus = async () =>
    ((await (await request.get("/api/v1/superadmin/companies", { headers: AUTH })).json()) as { id: string; owner: { state: string; name?: string } }[]).find(
      (c) => c.id === company.id,
    )!.owner;
  expect((await ownerStatus()).state).toBe("none");

  // ── приглашение: статус «ожидает», ссылку можно показать повторно и перевыпустить ────────
  const invite = await (
    await request.post("/api/v1/superadmin/invites", { headers: AUTH, data: { company_id: company.id, full_name: "Асхат Нуров" } })
  ).json();
  expect((await ownerStatus()).state).toBe("pending");
  const again = await (await request.get(`/api/v1/superadmin/invites/${invite.id}/link`, { headers: AUTH })).json();
  expect(again.invite_url).toBe(invite.invite_url);
  const reissued = await (await request.post(`/api/v1/superadmin/invites/${invite.id}/reissue`, { headers: AUTH })).json();
  expect((await request.post("/api/v1/invites/preview", { data: { token: tokenOf(invite.invite_url) } })).status()).toBe(404);

  // ── владелец активирует приглашение; это его обычный вход (localStorage) ─────────────
  await page.goto(`/invite/accept?token=${tokenOf(reissued.invite_url)}`);
  await page.getByLabel("Телефон", { exact: true }).fill("7027778899");
  await page.getByLabel("Придумайте пароль").fill(PASSWORD);
  await page.getByRole("checkbox", { name: /персональных данных|дербес деректер/ }).check();
  await page.getByRole("button", { name: "Зарегистрироваться" }).click();
  await expect(page).toHaveURL(/\/admin$/);
  expect(await ownerStatus()).toMatchObject({ state: "active", name: "Асхат Нуров" });
  const ownerToken = await page.evaluate(() => localStorage.getItem("autoslot:admin:token"));
  expect(ownerToken).toBeTruthy();

  // ── суперадмин входит как владелец во вкладке: обычный вход владельца не затёрт ───────
  const link = await (await request.post(`/api/v1/superadmin/companies/${company.id}/login-as-owner`, { headers: AUTH })).json();
  const support = await context.newPage();
  await support.goto(`/admin/auth?token=${tokenOf(link.login_url)}`);
  await expect(support).toHaveURL(/\/admin$/);
  await expect(support.getByText(/Режим поддержки: вы вошли как Асхат Нуров/)).toBeVisible();
  expect(await support.evaluate(() => sessionStorage.getItem("autoslot:admin:tab-token"))).toBeTruthy();
  expect(await support.evaluate(() => localStorage.getItem("autoslot:admin:token"))).toBe(ownerToken); // тот же, что и был
  expect((await request.post("/api/v1/admin/auth/verify-magic-link", { data: { token: tokenOf(link.login_url) } })).status()).toBe(401); // одноразовая
  await support.getByRole("button", { name: "Выйти" }).click(); // выход из режима поддержки стирает только вкладочную сессию
  await expect(support.getByText(/Режим поддержки/)).toHaveCount(0);
  expect(await support.evaluate(() => sessionStorage.getItem("autoslot:admin:tab-token"))).toBeNull();
  expect(await support.evaluate(() => localStorage.getItem("autoslot:admin:token"))).toBe(ownerToken); // обычный вход цел
  await support.close();
  await page.reload();
  await expect(page).toHaveURL(/\/admin$/); // владелец по-прежнему внутри
  await expect(page.getByRole("link", { name: "Команда" })).toBeVisible();
  await expect(page.getByText(/Режим поддержки/)).toHaveCount(0);

  // ── данные для проверки телефонов: услуга и запись с номером клиента ──────────────────
  const owner = { Authorization: `Bearer ${ownerToken}` };
  const service = await (await request.post("/api/v1/admin/services", { headers: owner, data: { name: "Диагностика", price: 5000, duration_minutes: 30 } })).json();
  const quick = await request.post("/api/v1/admin/bookings/quick", {
    headers: owner,
    data: { service_id: service.id, date: todayAlmaty(), time: "23:00", client_name: "Болат", client_phone: PHONE },
  });
  expect(quick.status(), await quick.text()).toBe(201);

  // ── мастер с шаблоном «Мастер»: расписание видит, номер клиента — нет ─────────────────
  const masterInvite = await (
    await request.post("/api/v1/admin/team/invites", {
      headers: owner,
      data: { role: "MASTER", organization_id: org.id, title: "Диагност", permissions: ["bookings:read", "bookings:write"] },
    })
  ).json();
  const masterCtx = await browser.newContext({ baseURL });
  const master = await masterCtx.newPage();
  await master.goto(`/invite/accept?token=${tokenOf(masterInvite.invite_url)}`);
  await master.getByLabel("Ваше имя").fill("Руслан Диагност");
  await master.getByLabel("Телефон", { exact: true }).fill("7025550011");
  await master.getByLabel("Придумайте пароль").fill(PASSWORD);
  await master.getByRole("checkbox", { name: /персональных данных|дербес деректер/ }).check();
  await master.getByRole("button", { name: "Зарегистрироваться" }).click();
  await expect(master).toHaveURL(/\/admin$/);
  await expect(master.getByText("Болат")).toBeVisible();
  await expect(master.getByText(MASKED)).toBeVisible();
  await expect(master.getByText(/номер скрыт/)).toBeVisible();
  await expect(master.getByText("7 701 123")).toHaveCount(0);
  await expect(master.getByRole("link", { name: /701 123/ })).toHaveCount(0); // звонить некуда
  for (const hidden of ["Услуги", "Посты", "График", "Команда", "Настройки"]) {
    await expect(master.getByRole("link", { name: hidden })).toHaveCount(0);
  }
  // настоящий номер не уходит из API вообще
  const masterJwt = await master.evaluate(() => localStorage.getItem("autoslot:admin:token"));
  const day = todayAlmaty();
  const masterView = await request.get(`/api/v1/admin/bookings?from_date=${day}&to_date=${day}`, { headers: { Authorization: `Bearer ${masterJwt}` } });
  expect(await masterView.text()).not.toContain("1234567");

  // ── владелец выдаёт право «Видеть телефоны клиентов» — действует сразу, без нового входа ──
  const users = await (await request.get("/api/v1/admin/team", { headers: owner })).json();
  const masterUser = users.users.find((u: { full_name: string }) => u.full_name === "Руслан Диагност");
  const patched = await request.patch(`/api/v1/admin/team/users/${masterUser.id}`, {
    headers: owner,
    data: { permissions: ["bookings:read", "bookings:write", "clients:view_phone"] },
  });
  expect(patched.status()).toBe(200);
  await master.reload();
  await expect(master.getByRole("link", { name: /701 123 45 67/ })).toBeVisible();
  await master.getByRole("link", { name: "Профиль" }).click();
  await expect(master.getByText("Диагност", { exact: true })).toBeVisible();
  await expect(master.getByText("Видеть телефоны клиентов")).toBeVisible();
  await masterCtx.close();

  // ── сброс доступа: владелец задаёт новый пароль по ссылке, старый перестаёт работать ───
  const activeOwner = await ownerStatus();
  const reset = await (await request.post(`/api/v1/superadmin/users/${(activeOwner as { user_id?: string }).user_id}/reset-invite`, { headers: AUTH })).json();
  const freshCtx = await browser.newContext({ baseURL });
  const fresh = await freshCtx.newPage();
  await fresh.goto(`/invite/accept?token=${tokenOf(reset.invite_url)}`);
  await expect(fresh.getByText("Восстановление доступа")).toBeVisible();
  await expect(fresh.getByLabel("Ваше имя")).toHaveCount(0);
  await fresh.getByLabel("Новый пароль").fill("brand-new-pass-9");
  await fresh.getByRole("checkbox", { name: /персональных данных|дербес деректер/ }).check();
  await fresh.getByRole("button", { name: "Сохранить пароль и войти" }).click();
  await expect(fresh).toHaveURL(/\/admin$/);
  await freshCtx.close();
  expect((await request.post("/api/v1/admin/auth/login", { data: { phone: "+77027778899", password: PASSWORD } })).status()).toBe(401);
  expect((await request.post("/api/v1/admin/auth/login", { data: { phone: "+77027778899", password: "brand-new-pass-9" } })).status()).toBe(200);
});
