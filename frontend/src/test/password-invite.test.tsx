import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToken, getToken, setToken } from "@/lib/adminSession";
import InviteAcceptPage from "@/pages/InviteAcceptPage";
import AdminLayout from "@/pages/admin/AdminLayout";
import BookingsPage from "@/pages/admin/BookingsPage";
import LoginPage from "@/pages/admin/LoginPage";
import type { AdminMe } from "@/types";
import { agree } from "./consent";

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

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
      if (call.method === "GET" && call.path === "/public-config") return json(200, { telegram_bot_username: "autoslot_bot" });
      return json(404, { detail: `no mock for ${call.method} ${call.path}` });
    }),
  );
  return calls;
}

const ME: AdminMe = {
  id: "o1",
  name: "Nomad Auto",
  slug: "nomad-auto",
  timezone: "Asia/Almaty",
  currency: "KZT",
  role: "MANAGER",
  user: { id: "u1", full_name: "Айбек", phone: "+77021112233", role: "MANAGER" },
  company: null,
  branches: [{ id: "o1", name: "Nomad Auto", slug: "nomad-auto" }],
};

const dayRoutes: Handler = (c) => {
  if (c.method === "GET" && c.path === "/admin/auth/me") return json(200, ME);
  if (c.method === "GET" && (c.path === "/admin/work-bays" || c.path === "/admin/services" || c.path === "/admin/bookings")) {
    return json(200, []);
  }
  return undefined;
};

function renderApp(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/login" element={<LoginPage />} />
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
});
afterEach(cleanup);

describe("вход по телефону и паролю", () => {
  it("форма: поле телефона type=tel, пароль type=password, Telegram остаётся альтернативой", async () => {
    mockApi();
    renderApp("/admin/login");

    const phone = await screen.findByLabelText("Телефон");
    expect(phone).toHaveAttribute("type", "tel");
    expect(screen.getByLabelText("Пароль")).toHaveAttribute("type", "password");
    expect(await screen.findByRole("link", { name: "Открыть Telegram-бота" })).toHaveAttribute(
      "href",
      "https://t.me/autoslot_bot?start=login",
    );
  });

  it("успешный вход отправляет E.164, сохраняет JWT и открывает кабинет", async () => {
    const calls = mockApi(
      (c) => (c.method === "POST" && c.path === "/admin/auth/login" ? json(200, { access_token: "jwt-pw", token_type: "bearer", expires_in: 100 }) : undefined),
      dayRoutes,
    );
    const user = userEvent.setup();
    renderApp("/admin/login");

    await user.type(await screen.findByLabelText("Телефон"), "7021112233");
    await user.type(screen.getByLabelText("Пароль"), "correct-horse-1");
    await user.click(screen.getByRole("button", { name: "Войти" }));

    await waitFor(() => expect(getToken()).toBe("jwt-pw"));
    expect(calls.find((c) => c.path === "/admin/auth/login")?.body).toEqual({
      phone: "+77021112233",
      password: "correct-horse-1",
    });
    expect(await screen.findByRole("heading", { name: /Сегодня/ })).toBeInTheDocument();
  });

  it("неверная пара — одно и то же сообщение, сессия не сохраняется", async () => {
    mockApi((c) =>
      c.path === "/admin/auth/login" ? json(401, { detail: "Неверный телефон или пароль", code: "unauthorized" }) : undefined,
    );
    const user = userEvent.setup();
    renderApp("/admin/login");

    await user.type(await screen.findByLabelText("Телефон"), "7021112233");
    await user.type(screen.getByLabelText("Пароль"), "bad");
    await user.click(screen.getByRole("button", { name: "Войти" }));

    expect(await screen.findByText("Неверный телефон или пароль")).toBeInTheDocument();
    expect(getToken()).toBeNull();
  });

  it("не отправляет запрос с неполным номером или пустым паролем", async () => {
    const calls = mockApi();
    const user = userEvent.setup();
    renderApp("/admin/login");

    await user.type(await screen.findByLabelText("Телефон"), "702");
    await user.click(screen.getByRole("button", { name: "Войти" }));

    expect(await screen.findByText("Введите номер телефона полностью")).toBeInTheDocument();
    expect(screen.getByText("Введите пароль")).toBeInTheDocument();
    expect(calls.some((c) => c.path === "/admin/auth/login")).toBe(false);
  });

  it("429 показывает, через сколько повторить", async () => {
    mockApi((c) =>
      c.path === "/admin/auth/login" ? json(429, { detail: "Слишком много запросов", code: "rate_limited" }, { "retry-after": "42" }) : undefined,
    );
    const user = userEvent.setup();
    renderApp("/admin/login");

    await user.type(await screen.findByLabelText("Телефон"), "7021112233");
    await user.type(screen.getByLabelText("Пароль"), "whatever1");
    await user.click(screen.getByRole("button", { name: "Войти" }));

    expect(await screen.findByText(/Повторите через 42 с/)).toBeInTheDocument();
  });
});

describe("страница приглашения", () => {
  const PREVIEW = {
    company_name: "Denso Service",
    organization_name: "Denso Север",
    role: "MASTER" as const,
    phone: null,
    full_name: null,
  };
  const previewRoute = (body: object = PREVIEW): Handler => (c) =>
    c.path === "/invites/preview" ? json(200, body) : undefined;

  it("показывает, куда и кем приглашают, и не расходует ссылку при показе", async () => {
    const calls = mockApi(previewRoute());
    renderApp("/invite/accept?token=tok-1234567890");

    expect(await screen.findByText(/Вас приглашают в «Denso Север» в роли «Мастер»/)).toBeInTheDocument();
    expect(calls.map((c) => c.path)).toEqual(["/invites/preview"]);
    expect(calls[0].body).toEqual({ token: "tok-1234567890" });
    expect(screen.getByLabelText("Придумайте пароль")).toHaveAttribute("type", "password");
  });

  it("без согласия на обработку данных регистрация не отправляется; ссылка на политику — в новой вкладке", async () => {
    const calls = mockApi(previewRoute());
    const user = userEvent.setup();
    renderApp("/invite/accept?token=tok-1234567890");

    await user.type(await screen.findByLabelText("Ваше имя"), "Нурлан");
    await user.type(screen.getByLabelText("Телефон"), "7023334455");
    await user.type(screen.getByLabelText("Придумайте пароль"), "password-123");
    const policy = screen.getByRole("link", { name: "Политику конфиденциальности" });
    expect(policy).toHaveAttribute("href", "/privacy");
    expect(policy).toHaveAttribute("target", "_blank");

    await user.click(screen.getByRole("button", { name: "Зарегистрироваться" }));
    expect(screen.getByText("Отметьте согласие, чтобы продолжить")).toBeInTheDocument();
    expect(calls.some((c) => c.path === "/invites/accept")).toBe(false);

    await agree(user);
    expect(screen.queryByText("Отметьте согласие, чтобы продолжить")).not.toBeInTheDocument();
  });

  it("регистрация: отправляет имя, телефон, пароль, сохраняет JWT и ведёт в кабинет", async () => {
    const calls = mockApi(
      previewRoute(),
      (c) => (c.path === "/invites/accept" ? json(201, { access_token: "jwt-invite", token_type: "bearer", expires_in: 100 }) : undefined),
      dayRoutes,
    );
    const user = userEvent.setup();
    renderApp("/invite/accept?token=tok-1234567890");

    await user.type(await screen.findByLabelText("Ваше имя"), "  Нурлан Сериков ");
    await user.type(screen.getByLabelText("Телефон"), "7023334455");
    await user.type(screen.getByLabelText("Придумайте пароль"), "password-123");
    await agree(user);
    await user.click(screen.getByRole("button", { name: "Зарегистрироваться" }));

    await waitFor(() => expect(getToken()).toBe("jwt-invite"));
    expect(calls.find((c) => c.path === "/invites/accept")?.body).toEqual({
      token: "tok-1234567890",
      full_name: "Нурлан Сериков",
      phone: "+77023334455",
      password: "password-123",
    });
    expect(await screen.findByRole("heading", { name: /Сегодня/ })).toBeInTheDocument();
  });

  it("имя и телефон из приглашения подставлены; телефон нельзя изменить и он не отправляется", async () => {
    const calls = mockApi(
      previewRoute({ ...PREVIEW, phone: "+77023334455", full_name: "Из приглашения" }),
      (c) => (c.path === "/invites/accept" ? json(201, { access_token: "jwt-x", token_type: "bearer", expires_in: 1 }) : undefined),
      dayRoutes,
    );
    const user = userEvent.setup();
    renderApp("/invite/accept?token=tok-1234567890");

    expect(await screen.findByLabelText("Ваше имя")).toHaveValue("Из приглашения");
    const phone = screen.getByLabelText("Телефон");
    expect(phone).toHaveAttribute("readonly");
    expect(phone).toHaveValue("+7 702 333 44 55");

    await user.type(screen.getByLabelText("Придумайте пароль"), "password-123");
    await agree(user);
    await user.click(screen.getByRole("button", { name: "Зарегистрироваться" }));

    await waitFor(() => expect(calls.some((c) => c.path === "/invites/accept")).toBe(true));
    expect(calls.find((c) => c.path === "/invites/accept")?.body).toEqual({
      token: "tok-1234567890",
      full_name: "Из приглашения",
      password: "password-123",
    });
  });

  it("проверяет поля на месте и не шлёт запрос", async () => {
    const calls = mockApi(previewRoute());
    const user = userEvent.setup();
    renderApp("/invite/accept?token=tok-1234567890");

    await user.type(await screen.findByLabelText("Придумайте пароль"), "short");
    await agree(user);
    await user.click(screen.getByRole("button", { name: "Зарегистрироваться" }));

    expect(await screen.findByText("Введите имя — минимум 2 символа")).toBeInTheDocument();
    expect(screen.getByText("Введите номер телефона полностью")).toBeInTheDocument();
    expect(screen.getByText("Пароль — не короче 8 символов")).toBeInTheDocument();
    expect(calls.some((c) => c.path === "/invites/accept")).toBe(false);
  });

  it("номер уже занят — подсказка у поля телефона, ссылка не пропадает", async () => {
    mockApi(
      previewRoute(),
      (c) =>
        c.path === "/invites/accept"
          ? json(409, { detail: "Этот номер уже зарегистрирован", code: "phone_already_registered" })
          : undefined,
    );
    const user = userEvent.setup();
    renderApp("/invite/accept?token=tok-1234567890");

    await user.type(await screen.findByLabelText("Ваше имя"), "Нурлан");
    await user.type(screen.getByLabelText("Телефон"), "7023334455");
    await user.type(screen.getByLabelText("Придумайте пароль"), "password-123");
    await agree(user);
    await user.click(screen.getByRole("button", { name: "Зарегистрироваться" }));

    expect(await screen.findByText(/номер уже зарегистрирован/)).toBeInTheDocument();
    expect(getToken()).toBeNull();
    expect(screen.getByRole("button", { name: "Зарегистрироваться" })).toBeEnabled();
  });

  it("недействительная ссылка — понятный экран, без формы", async () => {
    mockApi((c) => (c.path === "/invites/preview" ? json(404, { detail: "Ссылка недействительна", code: "invalid_invite" }) : undefined));
    renderApp("/invite/accept?token=tok-1234567890");

    expect(await screen.findByText("Приглашение недействительно")).toBeInTheDocument();
    expect(screen.queryByLabelText("Придумайте пароль")).not.toBeInTheDocument();
  });

  it("ссылку использовали между показом и отправкой — переходит на экран «недействительно»", async () => {
    mockApi(
      previewRoute(),
      (c) => (c.path === "/invites/accept" ? json(404, { detail: "Ссылка недействительна", code: "invalid_invite" }) : undefined),
    );
    const user = userEvent.setup();
    renderApp("/invite/accept?token=tok-1234567890");

    await user.type(await screen.findByLabelText("Ваше имя"), "Нурлан");
    await user.type(screen.getByLabelText("Телефон"), "7023334455");
    await user.type(screen.getByLabelText("Придумайте пароль"), "password-123");
    await agree(user);
    await user.click(screen.getByRole("button", { name: "Зарегистрироваться" }));

    expect(await screen.findByText("Приглашение недействительно")).toBeInTheDocument();
  });

  it("без токена в ссылке объясняет, что делать", async () => {
    const calls = mockApi();
    renderApp("/invite/accept");
    expect(await screen.findByText(/нет приглашения/)).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });
});

describe("сессия сотрудника", () => {
  it("кабинет открывается с Bearer; роль из /me управляет разделами", async () => {
    setToken("jwt-1");
    const calls = mockApi(dayRoutes);
    renderApp("/admin");

    expect(await screen.findByRole("heading", { name: /Сегодня/ })).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/admin/auth/me")?.headers.Authorization).toBe("Bearer jwt-1");
    // менеджеру недоступны «Команда» и «Настройки»
    expect(screen.getByRole("link", { name: "Услуги" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Команда" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Настройки" })).not.toBeInTheDocument();
  });
});
