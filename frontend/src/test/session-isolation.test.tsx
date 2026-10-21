import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listServices } from "@/api/admin";
import {
  activeScope,
  clearToken,
  getBranch,
  getToken,
  hasPersistentToken,
  setBranch,
  setToken,
} from "@/lib/adminSession";
import InviteAcceptPage from "@/pages/InviteAcceptPage";
import AdminLayout from "@/pages/admin/AdminLayout";
import AuthPage from "@/pages/admin/AuthPage";
import BookingsPage from "@/pages/admin/BookingsPage";
import type { AdminMe } from "@/types";
import { agree } from "./consent";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

type Call = { method: string; path: string; body?: any; headers: Record<string, string> };
type Handler = (call: Call) => Response | undefined;

function mockApi(...handlers: Handler[]): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const call: Call = {
        method: init?.method ?? "GET",
        path: new URL(String(input), "http://localhost").pathname.replace("/api/v1", ""),
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        headers: (init?.headers ?? {}) as Record<string, string>,
      };
      calls.push(call);
      for (const h of handlers) {
        const res = h(call);
        if (res) return res;
      }
      return json(404, { detail: `no mock for ${call.method} ${call.path}`, code: "not_found" });
    }),
  );
  return calls;
}

const ME: AdminMe = {
  id: "a1",
  name: "Denso Север",
  slug: "denso-north",
  timezone: "Asia/Almaty",
  currency: "KZT",
  role: "OWNER",
  user: { id: "owner1", full_name: "Нурлан", phone: "+77023334455", role: "OWNER" },
  company: { id: "c1", name: "Denso Service" },
  branches: [
    { id: "a1", name: "Denso Север", slug: "denso-north" },
    { id: "b1", name: "Denso Юг", slug: "denso-south" },
  ],
};
const emptyDay: Handler = (c) =>
  c.method === "GET" && ["/admin/work-bays", "/admin/services", "/admin/bookings"].includes(c.path) ? json(200, []) : undefined;

function renderApp(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/auth" element={<AuthPage />} />
        <Route path="/admin/login" element={<p>LOGIN PAGE</p>} />
        <Route path="/invite/accept" element={<InviteAcceptPage />} />
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<BookingsPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.unstubAllGlobals();
  clearToken();
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(cleanup);

describe("два хранилища сессии", () => {
  it("вкладочная сессия не трогает постоянную, а выход из неё оставляет обычный вход браузера", () => {
    setToken("owner-jwt");
    setBranch("b1");
    expect(activeScope()).toBe("persistent");

    setToken("support-jwt", "tab");

    expect(getToken()).toBe("support-jwt"); // во вкладке действует поддержка
    expect(activeScope()).toBe("tab");
    expect(localStorage.getItem("autoslot:admin:token")).toBe("owner-jwt"); // обычный вход цел
    expect(localStorage.getItem("autoslot:admin:branch")).toBe("b1"); // и выбранный филиал владельца тоже
    expect(getBranch()).toBeNull(); // у вкладочной сессии свой выбор

    setBranch("a1"); // выбор во вкладке поддержки
    expect(localStorage.getItem("autoslot:admin:branch")).toBe("b1");

    clearToken(); // «Выйти» в режиме поддержки
    expect(getToken()).toBe("owner-jwt");
    expect(activeScope()).toBe("persistent");
    expect(getBranch()).toBe("b1");
  });

  it("выход из обычной сессии стирает токен и выбор филиала", () => {
    setToken("owner-jwt");
    setBranch("b1");
    clearToken();
    expect(getToken()).toBeNull();
    expect(getBranch()).toBeNull();
    expect(hasPersistentToken()).toBe(false);
  });

  it("новый вход сбрасывает выбор филиала прежнего", () => {
    setToken("owner-jwt");
    setBranch("b1");
    setToken("other-jwt");
    expect(getBranch()).toBeNull();
  });

  it("запросы кабинета идут с токеном и филиалом активной сессии", async () => {
    setToken("owner-jwt");
    setBranch("b1");
    setToken("support-jwt", "tab");
    setBranch("a1");
    const calls = mockApi((c) => (c.path === "/admin/services" ? json(200, []) : undefined));

    await listServices();

    expect(calls[0].headers.Authorization).toBe("Bearer support-jwt");
    expect(calls[0].headers["X-Organization-Id"]).toBe("a1");
  });

  it("токен владельца не меняется при переключении филиала: меняется только контекст", async () => {
    setToken("owner-jwt");
    const calls = mockApi(
      (c) => (c.path === "/admin/auth/me" ? json(200, ME) : undefined),
      emptyDay,
    );
    const user = userEvent.setup();
    renderApp("/admin");

    await user.selectOptions(await screen.findByRole("combobox", { name: "Филиал" }), "b1");

    await waitFor(() => expect(getBranch()).toBe("b1"));
    expect(getToken()).toBe("owner-jwt");
    expect(calls.filter((c) => c.path === "/admin/auth/me").every((c) => c.headers.Authorization === "Bearer owner-jwt")).toBe(true);
  });
});

describe("вход по ссылке и защита обычной сессии", () => {
  const VERIFY = "/admin/auth/verify-magic-link";
  const PREVIEW = "/admin/auth/preview-magic-link";
  const verifyOk = (access_token: string, session: "persistent" | "tab" = "persistent"): Handler => (c) =>
    c.path === VERIFY ? json(200, { access_token, token_type: "bearer", expires_in: 100, session, impersonated: session === "tab" }) : undefined;

  it("обычного входа нет — сразу обмен без предпросмотра, сессия по ответу сервера", async () => {
    const calls = mockApi(verifyOk("jwt-new"), (c) => (c.path === "/admin/auth/me" ? json(200, ME) : undefined), emptyDay);
    renderApp("/admin/auth?token=link-token-12345");
    await screen.findByRole("heading", { name: /Сегодня/ });
    expect(calls.some((c) => c.path === PREVIEW)).toBe(false);
    expect(localStorage.getItem("autoslot:admin:token")).toBe("jwt-new");
  });

  it("ссылка суперадмина (tab): токен только во вкладке, обычный вход владельца не затёрт", async () => {
    setToken("owner-jwt");
    mockApi(
      (c) => (c.path === PREVIEW ? json(200, { kind: "user", name: "Нурлан", detail: "Denso Service · OWNER", session: "tab", impersonated: true }) : undefined),
      verifyOk("support-jwt", "tab"),
      (c) => (c.path === "/admin/auth/me" ? json(200, { ...ME, impersonated: true }) : undefined),
      emptyDay,
    );
    renderApp("/admin/auth?token=link-token-12345");

    await screen.findByRole("heading", { name: /Сегодня/ });
    expect(sessionStorage.getItem("autoslot:admin:tab-token")).toBe("support-jwt");
    expect(localStorage.getItem("autoslot:admin:token")).toBe("owner-jwt");
    expect(screen.queryByText("В этом браузере уже выполнен вход")).not.toBeInTheDocument(); // спрашивать не о чем
    expect(screen.getByText(/Режим поддержки: вы вошли как Нурлан/)).toBeInTheDocument();
  });

  it("обычная ссылка при живом входе другого кабинета: вопрос, «Остаться» не расходует ссылку", async () => {
    setToken("owner-jwt");
    const calls = mockApi(
      (c) => (c.path === PREVIEW ? json(200, { kind: "organization", name: "Denso Север", detail: null, session: "persistent", impersonated: false }) : undefined),
      verifyOk("branch-jwt"),
      (c) => (c.path === "/admin/auth/me" ? json(200, ME) : undefined),
      emptyDay,
    );
    const user = userEvent.setup();
    renderApp("/admin/auth?token=link-token-12345");

    expect(await screen.findByText("В этом браузере уже выполнен вход")).toBeInTheDocument();
    expect(screen.getByText(/открывает кабинет «Denso Север»/)).toBeInTheDocument();
    expect(calls.some((c) => c.path === VERIFY)).toBe(false); // пока никто не решил — токен цел

    await user.click(screen.getByRole("button", { name: "Остаться в текущей сессии" }));

    await screen.findByRole("heading", { name: /Сегодня/ });
    expect(getToken()).toBe("owner-jwt");
    expect(calls.some((c) => c.path === VERIFY)).toBe(false);
  });

  it("«Заменить текущий вход» обменивает ссылку и подменяет сессию", async () => {
    setToken("owner-jwt");
    setBranch("b1");
    mockApi(
      (c) => (c.path === PREVIEW ? json(200, { kind: "organization", name: "Denso Север", detail: null, session: "persistent", impersonated: false }) : undefined),
      verifyOk("branch-jwt"),
      (c) => (c.path === "/admin/auth/me" ? json(200, ME) : undefined),
      emptyDay,
    );
    const user = userEvent.setup();
    renderApp("/admin/auth?token=link-token-12345");

    await user.click(await screen.findByRole("button", { name: "Заменить текущий вход" }));

    await screen.findByRole("heading", { name: /Сегодня/ });
    expect(getToken()).toBe("branch-jwt");
    expect(getBranch()).toBeNull(); // выбор филиала прежнего входа не переносится
  });

  it("предпросмотр недоступен (старый сервер) — решает обмен токена; недействительная ссылка не трогает вход", async () => {
    setToken("owner-jwt");
    mockApi((c) => (c.path === VERIFY ? json(401, { detail: "Ссылка недействительна" }) : undefined));
    renderApp("/admin/auth?token=link-token-12345");

    expect(await screen.findByText("Ссылка не сработала")).toBeInTheDocument();
    expect(getToken()).toBe("owner-jwt");
  });
});

describe("приглашение при живой сессии", () => {
  const PREVIEW_INVITE = (reset = false): Handler => (c) =>
    c.path === "/invites/preview"
      ? json(200, { company_name: "Denso Service", organization_name: "Denso Юг", role: "MASTER", phone: null, full_name: null, title: null, reset })
      : undefined;
  const accept: Handler = (c) =>
    c.path === "/invites/accept" ? json(201, { access_token: "new-user-jwt", token_type: "bearer", expires_in: 100 }) : undefined;

  async function fill(user: ReturnType<typeof userEvent.setup>) {
    await user.type(await screen.findByLabelText("Ваше имя"), "Руслан");
    await user.type(screen.getByLabelText("Телефон"), "7025556677");
    await user.type(screen.getByLabelText("Придумайте пароль"), "password-123");
    await agree(user);
    await user.click(screen.getByRole("button", { name: "Зарегистрироваться" }));
  }

  it("новый аккаунт не затирает чужой вход молча: можно оставить текущий", async () => {
    setToken("owner-jwt");
    mockApi(PREVIEW_INVITE(), accept, (c) => (c.path === "/admin/auth/me" ? json(200, ME) : undefined), emptyDay);
    const user = userEvent.setup();
    renderApp("/invite/accept?token=tok-1234567890");

    await fill(user);
    expect(await screen.findByText("Аккаунт создан")).toBeInTheDocument();
    expect(getToken()).toBe("owner-jwt");

    await user.click(screen.getByRole("button", { name: "Остаться в текущей сессии" }));
    expect(getToken()).toBe("owner-jwt");
  });

  it("…или войти как новый", async () => {
    setToken("owner-jwt");
    mockApi(PREVIEW_INVITE(), accept, (c) => (c.path === "/admin/auth/me" ? json(200, ME) : undefined), emptyDay);
    const user = userEvent.setup();
    renderApp("/invite/accept?token=tok-1234567890");

    await fill(user);
    await user.click(await screen.findByRole("button", { name: "Войти как новый аккаунт" }));
    expect(getToken()).toBe("new-user-jwt");
  });

  it("«вернуть доступ»: только новый пароль, имя и телефон не просятся", async () => {
    const calls = mockApi(
      (c) =>
        c.path === "/invites/preview"
          ? json(200, { company_name: "Denso Service", organization_name: null, role: "OWNER", phone: "+77023334455", full_name: "Нурлан Сериков", title: null, reset: true })
          : undefined,
      accept,
      (c) => (c.path === "/admin/auth/me" ? json(200, ME) : undefined),
      emptyDay,
    );
    const user = userEvent.setup();
    renderApp("/invite/accept?token=tok-1234567890");

    expect(await screen.findByText("Восстановление доступа")).toBeInTheDocument();
    expect(screen.getByText(/Задайте новый пароль для Нурлан Сериков/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Ваше имя")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Телефон")).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Новый пароль"), "new-password-77");
    await agree(user);
    await user.click(screen.getByRole("button", { name: "Сохранить пароль и войти" }));

    await waitFor(() => expect(getToken()).toBe("new-user-jwt"));
    expect(calls.find((c) => c.path === "/invites/accept")?.body).toEqual({ token: "tok-1234567890", password: "new-password-77" });
  });
});
