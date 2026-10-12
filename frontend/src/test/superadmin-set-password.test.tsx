import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/Toast";
import { clearToken } from "@/lib/adminSession";
import { GENERATED_PASSWORD_LENGTH, generatePassword } from "@/lib/generatePassword";
import SuperadminPage from "@/pages/SuperadminPage";
import type { SuperadminAccountUser, SuperadminAccounts, SuperadminOrgListItem } from "@/types";

/* Суперадминка → «Пользователи и доступы»: «Задать пароль…» (ручная установка) и «Войти в кабинет» (режим поддержки). */

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const noContent = () => new Response(null, { status: 204 });

type Call = { method: string; path: string; query: URLSearchParams; body?: any };
type Handler = (call: Call) => Response | undefined;

function mockApi(...handlers: Handler[]): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const call: Call = {
        method: init?.method ?? "GET",
        path: url.pathname.replace("/api/v1", ""),
        query: url.searchParams,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      };
      calls.push(call);
      for (const h of handlers) {
        const res = h(call);
        if (res) return res;
      }
      return json(404, { detail: `no mock for ${call.method} ${call.path}` });
    }),
  );
  return calls;
}

const user = (over: Partial<SuperadminAccountUser>): SuperadminAccountUser => ({
  id: "u1",
  full_name: "Нурлан Владелец",
  phone: "+77023334455",
  role: "OWNER",
  is_active: true,
  company_id: null,
  organization_id: "o1",
  organization_name: "Нур Авто",
  permissions: [],
  created_at: "2026-10-07T10:00:00Z",
  ...over,
});

const ORG: SuperadminOrgListItem = {
  id: "o1",
  name: "Нур Авто",
  slug: "nur-auto",
  phone: "+77010000000",
  address: "Алматы",
  city: "Алматы",
  timezone: "Asia/Almaty",
  is_active: true,
  telegram_linked: true,
  created_at: "2026-10-06T10:00:00Z",
};

const ACCOUNTS: SuperadminAccounts = {
  users: [
    user({ id: "u1" }),
    user({ id: "u2", full_name: "Айбек Мастер", role: "MASTER", phone: "+77021112233", is_active: false }),
  ],
  invites: [],
};

const PASSWORD_ROUTE = (id: string, respond: () => Response): Handler => (c) =>
  c.method === "POST" && c.path === `/superadmin/users/${id}/set-password` ? respond() : undefined;

function api(...extra: Handler[]) {
  return mockApi(
    ...extra,
    (c) => {
      if (c.method === "GET" && c.path === "/superadmin/organizations") return json(200, [ORG]);
      if (c.method === "GET" && c.path === "/superadmin/companies") return json(200, []);
      if (c.method === "GET" && c.path === "/superadmin/users") return json(200, ACCOUNTS);
      return undefined;
    },
  );
}

async function openUsers() {
  const u = userEvent.setup();
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={["/superadmin"]}>
        <Routes>
          <Route path="/superadmin/login" element={<p>LOGIN</p>} />
          <Route path="/superadmin" element={<SuperadminPage />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );
  await u.click(await screen.findByRole("tab", { name: "Пользователи и доступы" }));
  await screen.findByRole("list", { name: "Аккаунты" });
  return u;
}

async function pick(u: ReturnType<typeof userEvent.setup>, who: string, item: RegExp) {
  await u.click(screen.getByRole("button", { name: `Действия: ${who}` }));
  await u.click(screen.getByRole("menuitem", { name: item }));
}

function fakeTab() {
  const tab = { opener: {} as unknown, document: { title: "", body: { textContent: "" } }, location: { href: "" }, close: vi.fn() };
  vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
  return tab;
}

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearToken();
});
afterEach(cleanup);

// ───────────────────────────── генератор ─────────────────────────────

describe("generatePassword", () => {
  const AMBIGUOUS = /[0O1lI]/;

  it("12 символов, без похожих знаков, с заглавной, строчной, цифрой и одним символом из #@$%", () => {
    for (let i = 0; i < 300; i++) {
      const p = generatePassword();
      expect(p).toHaveLength(GENERATED_PASSWORD_LENGTH);
      expect(GENERATED_PASSWORD_LENGTH).toBe(12);
      expect(p).not.toMatch(AMBIGUOUS);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/[2-9]/);
      expect(p.match(/[#@$%]/g)).toHaveLength(1);
      expect(p).toMatch(/^[A-Za-z2-9#@$%]+$/);
    }
  });

  it("каждый раз новый и берётся из crypto", () => {
    const spy = vi.spyOn(crypto, "getRandomValues");
    const seen = new Set(Array.from({ length: 100 }, () => generatePassword()));
    expect(seen.size).toBeGreaterThan(98);
    expect(spy).toHaveBeenCalled();
  });

  it("спецсимвол не прибит к одному месту", () => {
    const positions = new Set(Array.from({ length: 200 }, () => generatePassword().search(/[#@$%]/)));
    expect(positions.size).toBeGreaterThan(5);
  });

  it("проходит серверную проверку длины (8–72 байта)", () => {
    const bytes = new TextEncoder().encode(generatePassword()).length;
    expect(bytes).toBeGreaterThanOrEqual(8);
    expect(bytes).toBeLessThanOrEqual(72);
  });
});

// ───────────────────────────── «Задать пароль…» ─────────────────────────────

describe("суперадмин: задать пароль вручную", () => {
  it("введённый пароль уходит на сервер, затем показывается и копируется в буфер", async () => {
    const calls = api(PASSWORD_ROUTE("u1", noContent));
    const u = await openUsers();

    await pick(u, "Нурлан Владелец", /Задать пароль/);
    const dialog = await screen.findByRole("dialog", { name: "Задать пароль: Нурлан Владелец" });
    expect(within(dialog).getByText(/Все текущие сессии пользователя будут закрыты/)).toBeInTheDocument();
    await u.type(within(dialog).getByLabelText("Новый пароль"), "Slot#7aK92xQ");
    await u.click(within(dialog).getByRole("button", { name: "Задать пароль" }));

    const done = await screen.findByRole("dialog", { name: "Пароль задан: Нурлан Владелец" });
    expect(within(done).getByText("Slot#7aK92xQ")).toBeInTheDocument();
    const sent = calls.find((c) => c.path === "/superadmin/users/u1/set-password")!;
    expect(sent.method).toBe("POST");
    expect(sent.body).toEqual({ new_password: "Slot#7aK92xQ" });

    await u.click(within(done).getByRole("button", { name: "Копировать пароль" }));
    expect(await navigator.clipboard.readText()).toBe("Slot#7aK92xQ");

    await u.click(within(done).getByRole("button", { name: "Готово" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("Slot#7aK92xQ")).not.toBeInTheDocument(); // после закрытия пароль нигде не остаётся
  });

  it("«Сгенерировать случайный пароль» подставляет надёжный пароль, который и уходит на сервер", async () => {
    const calls = api(PASSWORD_ROUTE("u1", noContent));
    const u = await openUsers();

    await pick(u, "Нурлан Владелец", /Задать пароль/);
    const dialog = await screen.findByRole("dialog");
    const field = within(dialog).getByLabelText("Новый пароль") as HTMLInputElement;
    await u.click(within(dialog).getByRole("button", { name: "Сгенерировать случайный пароль" }));

    expect(field.value).toHaveLength(12);
    expect(field.value).toMatch(/[#@$%]/);
    const generated = field.value;
    await u.click(within(dialog).getByRole("button", { name: "Задать пароль" }));

    await screen.findByRole("dialog", { name: "Пароль задан: Нурлан Владелец" });
    expect(calls.find((c) => c.path === "/superadmin/users/u1/set-password")?.body).toEqual({ new_password: generated });
  });

  it("слишком короткий пароль не уходит на сервер", async () => {
    const calls = api(PASSWORD_ROUTE("u1", noContent));
    const u = await openUsers();

    await pick(u, "Нурлан Владелец", /Задать пароль/);
    const dialog = await screen.findByRole("dialog");
    await u.type(within(dialog).getByLabelText("Новый пароль"), "short");

    expect(within(dialog).getByText("Пароль не короче 8 символов")).toBeInTheDocument();
    await u.click(within(dialog).getByRole("button", { name: "Задать пароль" }));
    expect(calls.some((c) => c.path.endsWith("/set-password"))).toBe(false);
    expect(screen.getByRole("dialog", { name: "Задать пароль: Нурлан Владелец" })).toBeInTheDocument();
  });

  it("слишком длинный (больше 72 байт) пароль не уходит на сервер", async () => {
    const calls = api(PASSWORD_ROUTE("u1", noContent));
    const u = await openUsers();

    await pick(u, "Нурлан Владелец", /Задать пароль/);
    const dialog = await screen.findByRole("dialog");
    await u.type(within(dialog).getByLabelText("Новый пароль"), "я".repeat(37)); // 74 байта

    expect(within(dialog).getByText(/слишком длинный/)).toBeInTheDocument();
    await u.click(within(dialog).getByRole("button", { name: "Задать пароль" }));
    expect(calls.some((c) => c.path.endsWith("/set-password"))).toBe(false);
  });

  it("ошибка сервера показана в окне, пароль остаётся в поле для повторной попытки", async () => {
    api(PASSWORD_ROUTE("u1", () => json(404, { detail: "Пользователь не найден", code: "not_found" })));
    const u = await openUsers();

    await pick(u, "Нурлан Владелец", /Задать пароль/);
    const dialog = await screen.findByRole("dialog");
    await u.type(within(dialog).getByLabelText("Новый пароль"), "Slot#7aK92xQ");
    await u.click(within(dialog).getByRole("button", { name: "Задать пароль" }));

    expect(await within(dialog).findByText("Пользователь не найден")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Новый пароль")).toHaveValue("Slot#7aK92xQ");
    expect(screen.queryByRole("dialog", { name: /Пароль задан/ })).not.toBeInTheDocument();
  });

  it("отключённому пользователю пароль задать можно", async () => {
    const calls = api(PASSWORD_ROUTE("u2", noContent));
    const u = await openUsers();

    await u.click(screen.getByRole("button", { name: "Действия: Айбек Мастер" }));
    expect(screen.getByRole("menuitem", { name: /Задать пароль/ })).not.toHaveAttribute("aria-disabled", "true");
    await u.click(screen.getByRole("menuitem", { name: /Задать пароль/ }));
    const dialog = await screen.findByRole("dialog", { name: "Задать пароль: Айбек Мастер" });
    await u.type(within(dialog).getByLabelText("Новый пароль"), "Slot#7aK92xQ");
    await u.click(within(dialog).getByRole("button", { name: "Задать пароль" }));

    await screen.findByRole("dialog", { name: "Пароль задан: Айбек Мастер" });
    expect(calls.find((c) => c.path === "/superadmin/users/u2/set-password")?.method).toBe("POST");
  });
});

// ───────────────────────────── «Войти в кабинет» ─────────────────────────────

describe("суперадмин: войти в кабинет пользователя", () => {
  const LINK = "https://autoslot.kz/admin/auth?token=SUPPORT";
  const loginRoute: Handler = (c) =>
    c.method === "POST" && c.path === "/superadmin/users/u1/login-link"
      ? json(200, { login_url: LINK, expires_in_minutes: 10 })
      : undefined;

  it("открывает вкладку сразу по клику и ведёт её на одноразовую ссылку входа", async () => {
    const calls = api(loginRoute);
    const tab = fakeTab();
    const u = await openUsers();

    await pick(u, "Нурлан Владелец", /Войти в кабинет/);

    await waitFor(() => expect(tab.location.href).toBe(LINK));
    expect(window.open).toHaveBeenCalledTimes(1);
    expect(tab.opener).toBeNull(); // кабинет не получает доступа к суперадминке
    expect(calls.find((c) => c.path === "/superadmin/users/u1/login-link")?.method).toBe("POST");
  });

  it("вход не трогает localStorage: JWT пользователя сюда не попадает", async () => {
    api(loginRoute);
    fakeTab();
    const u = await openUsers();
    const before = JSON.stringify({ ...localStorage });

    await pick(u, "Нурлан Владелец", /Войти в кабинет/);
    await waitFor(() => expect(window.open).toHaveBeenCalled());

    expect(JSON.stringify({ ...localStorage })).toBe(before);
  });

  it("если вход закрыт (409), вкладка закрывается и причина показана", async () => {
    api((c) =>
      c.path === "/superadmin/users/u1/login-link" ? json(409, { detail: "СТО пользователя отключено: вход закрыт", code: "conflict" }) : undefined,
    );
    const tab = fakeTab();
    const u = await openUsers();

    await pick(u, "Нурлан Владелец", /Войти в кабинет/);

    expect(await screen.findByText(/СТО пользователя отключено: вход закрыт/)).toBeInTheDocument();
    expect(tab.close).toHaveBeenCalled();
    expect(tab.location.href).toBe("");
  });

  it("браузер заблокировал вкладку — ссылку можно скопировать вручную", async () => {
    api(loginRoute);
    vi.spyOn(window, "open").mockReturnValue(null);
    const u = await openUsers();

    await pick(u, "Нурлан Владелец", /Войти в кабинет/);

    const dialog = await screen.findByRole("dialog", { name: "Вход в кабинет: Нурлан Владелец" });
    expect(within(dialog).getByText(LINK)).toBeInTheDocument();
    expect(within(dialog).getByText(/заблокировал новую вкладку/)).toBeInTheDocument();
  });

  it("отключённому пользователю войти нельзя: пункт заблокирован и запрос не уходит", async () => {
    const calls = api(loginRoute);
    fakeTab();
    const u = await openUsers();

    await u.click(screen.getByRole("button", { name: "Действия: Айбек Мастер" }));
    const item = screen.getByRole("menuitem", { name: /Войти в кабинет/ });
    expect(item).toHaveAttribute("aria-disabled", "true");
    expect(within(item).getByText("Сначала включите пользователя")).toBeInTheDocument();
    await u.click(item);

    expect(calls.some((c) => c.path.endsWith("/login-link"))).toBe(false);
    expect(window.open).not.toHaveBeenCalled();
  });
});
