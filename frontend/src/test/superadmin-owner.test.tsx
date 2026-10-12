import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SuperadminPage from "@/pages/SuperadminPage";
import type { SuperadminCompany, SuperadminCompanyDetail, SuperadminOrgListItem, SuperadminOwnerStatus } from "@/types";
import { openMenu, pickAction } from "./menu";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

type Call = { method: string; path: string; body?: any };
type Handler = (call: Call) => Response | undefined;

function mockApi(...handlers: Handler[]): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const call: Call = {
        method: init?.method ?? "GET",
        path: new URL(String(input), "http://localhost").pathname.replace("/api/v1/superadmin", ""),
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      };
      calls.push(call);
      for (const h of handlers) {
        const res = h(call);
        if (res) return res;
      }
      return json(500, { detail: `unexpected ${call.method} ${call.path}` });
    }),
  );
  return calls;
}

const NORTH: SuperadminOrgListItem = {
  id: "o2", name: "Denso Север", slug: "denso-north", phone: "+77011234567", address: "Алматы, Абая 1", city: "Алматы",
  timezone: "Asia/Almaty", is_active: true, telegram_linked: true, created_at: "2026-10-05T10:00:00Z", company_id: "c1", company_name: "Denso Service",
};
const company = (owner?: SuperadminOwnerStatus, over: Partial<SuperadminCompany> = {}): SuperadminCompany => ({
  id: "c1", name: "Denso Service", slug: "denso", booking_url: "https://autoslot.kz/b/denso", branches_count: 1, created_at: "2026-10-06T10:00:00Z", owner, ...over,
});
const ACTIVE: SuperadminOwnerStatus = { state: "active", user_id: "u1", name: "Нурлан Сериков", phone: "+77023334455" };
const PENDING: SuperadminOwnerStatus = { state: "pending", invite_id: "i1" };
const LINK = { invite_url: "https://autoslot.kz/invite/accept?token=OWNER-LINK", expires_at: "2030-01-01T10:00:00Z" };
const RESET = { reset_url: "https://autoslot.kz/auth/reset-password?token=RESET-LINK", expires_at: "2030-01-01T10:00:00Z" };

const base = (c: SuperadminCompany): Handler[] => [
  (x) => (x.method === "GET" && x.path === "/organizations" ? json(200, [NORTH]) : undefined),
  (x) => (x.method === "GET" && x.path === "/companies" ? json(200, [c]) : undefined),
];

async function openCompanies() {
  const u = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/superadmin"]}>
      <Routes>
        <Route path="/superadmin/login" element={<p>LOGIN</p>} />
        <Route path="/superadmin" element={<SuperadminPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await u.click(await screen.findByRole("tab", { name: /Сети/ }));
  await screen.findByText("Denso Service");
  return u;
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("статус владельца сети", () => {
  it("активен: имя и телефон, кнопки «Войти в панель» и «Перевыпустить доступ»", async () => {
    mockApi(...base(company(ACTIVE)));
    await openCompanies();
    expect(screen.getByText("Активен: Нурлан Сериков (+7 702 333 44 55)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Войти в панель: Denso Service" })).toBeEnabled();
    const menu = await openMenu(userEvent.setup(), "Denso Service");
    expect(within(menu).getByRole("menuitem", { name: "Перевыпустить доступ: Denso Service" })).toBeInTheDocument();
    expect(screen.queryByText("Инвайт ожидает активации")).not.toBeInTheDocument();
  });

  it("ждёт активации: «Инвайт ожидает активации», «Скопировать ссылку» и «Перевыпустить»", async () => {
    mockApi(...base(company(PENDING)));
    await openCompanies();
    expect(screen.getByText("Инвайт ожидает активации")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Скопировать ссылку приглашения: Denso Service" })).toBeInTheDocument();
    const menu = await openMenu(userEvent.setup(), "Denso Service");
    expect(within(menu).getByRole("menuitem", { name: "Перевыпустить приглашение: Denso Service" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Войти в панель: Denso Service" })).not.toBeInTheDocument();
  });

  it("владельца нет (и старый ответ без поля owner): только «Пригласить владельца»", async () => {
    mockApi(...base(company(undefined)));
    await openCompanies();
    expect(screen.getByText("Владельца нет")).toBeInTheDocument();
    const menu = await openMenu(userEvent.setup(), "Denso Service");
    expect(within(menu).getByRole("menuitem", { name: "Пригласить владельца: Denso Service" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Войти в панель/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /Перевыпустить/ })).not.toBeInTheDocument();
  });

  it("отключённый владелец: так и написано, войти нельзя", async () => {
    mockApi(...base(company({ ...ACTIVE, state: "disabled" })));
    await openCompanies();
    expect(screen.getByText(/Владелец отключён: Нурлан Сериков/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Войти в панель/ })).not.toBeInTheDocument();
  });

  it("сеть без филиалов: «Войти в панель» недоступна", async () => {
    mockApi(...base(company(ACTIVE, { branches_count: 0 })));
    await openCompanies();
    expect(screen.getByRole("button", { name: "Войти в панель: Denso Service" })).toBeDisabled();
  });
});

describe("«Войти в панель» от лица владельца сети", () => {
  const loginRoute: Handler = (c) =>
    c.method === "POST" && c.path === "/companies/c1/login-as-owner"
      ? json(200, { login_url: "https://autoslot.kz/admin/auth?token=SUPPORT", expires_in_minutes: 10 })
      : undefined;

  function fakeTab() {
    const tab = { opener: {} as unknown, document: { title: "", body: { textContent: "" } }, location: { href: "" }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    return tab;
  }

  it("открывает вкладку сразу по клику и ведёт её на одноразовую ссылку входа", async () => {
    const calls = mockApi(loginRoute, ...base(company(ACTIVE)));
    const tab = fakeTab();
    const u = await openCompanies();

    await u.click(screen.getByRole("button", { name: "Войти в панель: Denso Service" }));

    await waitFor(() => expect(tab.location.href).toBe("https://autoslot.kz/admin/auth?token=SUPPORT"));
    expect(window.open).toHaveBeenCalledTimes(1);
    expect(tab.opener).toBeNull(); // страница кабинета не получает доступа к суперадминке
    expect(calls.find((c) => c.path === "/companies/c1/login-as-owner")?.method).toBe("POST");
  });

  it("если у сети нет активного владельца (409), вкладка закрывается и причина показана", async () => {
    mockApi(
      (c) => (c.path === "/companies/c1/login-as-owner" ? json(409, { detail: "У сети нет активного владельца", code: "conflict" }) : undefined),
      ...base(company(ACTIVE)),
    );
    const tab = fakeTab();
    const u = await openCompanies();

    await u.click(screen.getByRole("button", { name: "Войти в панель: Denso Service" }));

    expect(await screen.findByText("У сети нет активного владельца")).toBeInTheDocument();
    expect(tab.close).toHaveBeenCalled();
  });

  it("браузер заблокировал вкладку — ссылку можно скопировать вручную", async () => {
    mockApi(loginRoute, ...base(company(ACTIVE)));
    vi.spyOn(window, "open").mockReturnValue(null);
    const u = await openCompanies();

    await u.click(screen.getByRole("button", { name: "Войти в панель: Denso Service" }));

    const dialog = await screen.findByRole("dialog", { name: /Вход в кабинет: Denso Service/ });
    expect(within(dialog).getByText("https://autoslot.kz/admin/auth?token=SUPPORT")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Копировать ссылку" })).toBeInTheDocument();
  });
});

describe("ссылка приглашения, перевыпуск и возврат доступа", () => {
  it("«Скопировать ссылку»: повторно показывает ссылку живого приглашения", async () => {
    const calls = mockApi((c) => (c.method === "GET" && c.path === "/invites/i1/link" ? json(200, LINK) : undefined), ...base(company(PENDING)));
    const u = await openCompanies();

    await u.click(screen.getByRole("button", { name: "Скопировать ссылку приглашения: Denso Service" }));

    const dialog = await screen.findByRole("dialog", { name: /Приглашение владельца: Denso Service/ });
    expect(within(dialog).getByText(LINK.invite_url)).toBeInTheDocument();
    expect(calls.filter((c) => c.path === "/invites/i1/link")).toHaveLength(1);
  });

  it("ссылку восстановить нельзя (сменился секрет): подсказка перевыпустить", async () => {
    mockApi(
      (c) => (c.path === "/invites/i1/link" ? json(409, { detail: "Эту ссылку восстановить нельзя: перевыпустите приглашение", code: "conflict" }) : undefined),
      ...base(company(PENDING)),
    );
    const u = await openCompanies();
    await u.click(screen.getByRole("button", { name: "Скопировать ссылку приглашения: Denso Service" }));
    expect(await screen.findByText(/перевыпустите приглашение/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("«Перевыпустить»: новая ссылка показана, прежняя отозвана, список перечитан", async () => {
    const calls = mockApi(
      (c) => (c.method === "POST" && c.path === "/invites/i1/reissue" ? json(201, { id: "i2", ...LINK }) : undefined),
      ...base(company(PENDING)),
    );
    const u = await openCompanies();

    await pickAction(u, "Denso Service", "Перевыпустить приглашение: Denso Service");

    const dialog = await screen.findByRole("dialog", { name: /Новое приглашение: Denso Service/ });
    expect(within(dialog).getByText(LINK.invite_url)).toBeInTheDocument();
    expect(within(dialog).getByText(/Прежняя ссылка отозвана/)).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.method === "GET" && c.path === "/companies").length).toBeGreaterThanOrEqual(2));
  });

  it("активному владельцу «Перевыпустить доступ» даёт ссылку сброса пароля", async () => {
    const calls = mockApi(
      (c) => (c.method === "POST" && c.path === "/users/u1/reset-password-link" ? json(201, RESET) : undefined),
      ...base(company(ACTIVE)),
    );
    const u = await openCompanies();

    await pickAction(u, "Denso Service", "Перевыпустить доступ: Denso Service");

    const dialog = await screen.findByRole("dialog", { name: /Вернуть доступ: Denso Service/ });
    expect(within(dialog).getByText(/задаст новый пароль/)).toBeInTheDocument();
    expect(within(dialog).getByText(RESET.reset_url)).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/users/u1/reset-password-link")?.method).toBe("POST");
  });

  it("в карточке сети: «Ссылка» и «Перевыпустить» у приглашений, «Вернуть доступ» у сотрудников", async () => {
    const detail: SuperadminCompanyDetail = {
      ...company(ACTIVE),
      branches: [NORTH],
      users: [
        { id: "u1", full_name: "Нурлан Сериков", phone: "+77023334455", role: "OWNER", is_active: true, company_id: "c1", organization_id: null, organization_name: null, created_at: "2026-10-07T10:00:00Z" },
      ],
      invites: [
        { id: "i1", role: "OWNER", company_id: "c1", organization_id: null, organization_name: null, phone: null, full_name: null, expires_at: "2030-01-01T10:00:00Z", created_at: "2026-10-08T10:00:00Z" },
      ],
    };
    const calls = mockApi(
      (c) => (c.method === "GET" && c.path === "/companies/c1" ? json(200, detail) : undefined),
      (c) => (c.method === "GET" && c.path === "/invites/i1/link" ? json(200, LINK) : undefined),
      (c) => (c.method === "POST" && c.path === "/users/u1/reset-password-link" ? json(201, RESET) : undefined),
      ...base(company(ACTIVE)),
    );
    const u = await openCompanies();
    await u.click(screen.getByRole("button", { name: "Открыть сеть: Denso Service" }));
    const detailDialog = await screen.findByRole("dialog", { name: "Сеть: Denso Service" });

    await u.click(await within(detailDialog).findByRole("button", { name: "Вернуть доступ: Нурлан Сериков" }));
    expect(await screen.findByRole("dialog", { name: /Вернуть доступ: Нурлан Сериков/ })).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Готово" }));

    await u.click(within(detailDialog).getByRole("button", { name: /Показать ссылку: Владелец/ }));
    expect(await screen.findByRole("dialog", { name: "Ссылка приглашения" })).toBeInTheDocument();
    expect(calls.some((c) => c.path === "/invites/i1/link")).toBe(true);
  });
});
