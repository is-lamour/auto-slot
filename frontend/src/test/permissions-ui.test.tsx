import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BookingCard } from "@/components/admin/BookingCard";
import { ALL_PERMISSIONS, canAccess, roleForPermissions, sessionFromMe } from "@/lib/adminAccess";
import { clearToken, setToken } from "@/lib/adminSession";
import AdminLayout from "@/pages/admin/AdminLayout";
import BookingsPage from "@/pages/admin/BookingsPage";
import ProfilePage from "@/pages/admin/ProfilePage";
import TeamPage from "@/pages/admin/TeamPage";
import type { AdminBooking, AdminMe, TeamResponse, TeamUser } from "@/types";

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

const BRANCH = { id: "a1", name: "Denso Север", slug: "denso-north" };
const meWith = (over: Partial<AdminMe>): AdminMe => ({
  id: "a1",
  name: "Denso Север",
  slug: "denso-north",
  timezone: "Asia/Almaty",
  currency: "KZT",
  role: "MANAGER",
  user: { id: "me1", full_name: "Айбек", phone: "+77021112233", role: "MANAGER", title: "Диагност" },
  company: null,
  branches: [BRANCH],
  telegram_linked: false,
  impersonated: false,
  ...over,
});
const meRoute = (me: AdminMe): Handler => (c) => (c.method === "GET" && c.path === "/admin/auth/me" ? json(200, me) : undefined);

const booking = (over: Partial<AdminBooking> = {}): AdminBooking => ({
  id: "bk1",
  status: "pending",
  source: "client_widget",
  start_time: "2030-01-15T10:00:00+05:00",
  end_time: "2030-01-15T10:30:00+05:00",
  service: { id: "s1", name: "Замена масла", price: 12000, duration_minutes: 30 },
  work_bay: { id: "bay1", name: "Пост 1" },
  client_name: "Болат",
  client_phone: "+77011234567",
  car_brand_model: "Toyota Camry",
  car_plate: null,
  comment: null,
  created_at: "2030-01-14T08:00:00+05:00",
  ...over,
});

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/login" element={<p>LOGIN PAGE</p>} />
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<BookingsPage />} />
          <Route path="team" element={<TeamPage />} />
          <Route path="profile" element={<ProfilePage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

const refs: Handler = (c) =>
  c.method === "GET" && c.path === "/admin/work-bays"
    ? json(200, [{ id: "bay1", name: "Пост 1", is_active: true, sort_order: 1 }])
    : c.method === "GET" && c.path === "/admin/services"
      ? json(200, [{ id: "s1", name: "Замена масла", description: null, price: 12000, duration_minutes: 30, is_active: true }])
      : undefined;

beforeEach(() => {
  vi.unstubAllGlobals();
  clearToken();
  setToken("jwt-test");
});
afterEach(cleanup);

describe("права в навигации и логике доступа", () => {
  it("старый ответ /me без permissions читается по роли", () => {
    const master = sessionFromMe({ id: "o", name: "O", slug: "o", timezone: "UTC", currency: "KZT", role: "MASTER" });
    expect(master.permissions).toEqual(["bookings:read", "bookings:write", "bookings:cancel", "clients:view_phone"]);
    expect(canAccess(master, "services")).toBe(false);
    const legacy = sessionFromMe({ id: "o", name: "O", slug: "o", timezone: "UTC", currency: "KZT" });
    expect(legacy.role).toBe("OWNER");
    expect(legacy.permissions).toEqual(ALL_PERMISSIONS);
  });

  it("у владельца права не зависят от присланного списка; настройки СТО — только владельцу", () => {
    const owner = sessionFromMe(meWith({ role: "OWNER", permissions: [] }));
    expect(ALL_PERMISSIONS.every((p) => owner.permissions.includes(p))).toBe(true);
    expect(canAccess(owner, "settings")).toBe(true);
    const staff = sessionFromMe(meWith({ role: "MANAGER", permissions: [...ALL_PERMISSIONS] }));
    expect(canAccess(staff, "settings")).toBe(false); // даже со всеми правами: настройки не делегируются
    expect(canAccess(staff, "team")).toBe(true);
  });

  it("роль-метка приглашения выводится из прав", () => {
    expect(roleForPermissions(["bookings:read", "bookings:write"])).toBe("MASTER");
    expect(roleForPermissions(["bookings:read", "clients:view_phone"])).toBe("MASTER");
    expect(roleForPermissions(["bookings:read", "services:manage"])).toBe("MANAGER");
    expect(roleForPermissions(["team:manage"])).toBe("MANAGER");
  });

  it("разделы в навигации — по выданным правам", async () => {
    mockApi(meRoute(meWith({ permissions: ["bookings:read", "services:manage", "team:manage"] })), (c) => (c.path === "/admin/bookings" ? json(200, []) : undefined), refs);
    renderAt("/admin");
    await screen.findByRole("heading", { name: /Сегодня/ });
    for (const shown of ["Записи", "Услуги", "Команда"]) expect(screen.getByRole("link", { name: shown })).toBeInTheDocument();
    for (const hidden of ["Посты", "График", "Настройки"]) expect(screen.queryByRole("link", { name: hidden })).not.toBeInTheDocument();
  });
});

describe("карточка записи: телефон и действия по правам", () => {
  const noop = () => {};

  it("настоящий номер — ссылка для звонка", () => {
    render(<BookingCard booking={booking()} timezone="Asia/Almaty" busy={false} onStatus={noop} />);
    expect(screen.getByRole("link", { name: /\+7 701 123 45 67/ })).toHaveAttribute("href", "tel:+77011234567");
  });

  it("скрытый номер: маска без ссылки для звонка и пометка", () => {
    render(
      <BookingCard
        booking={booking({ client_phone: "+770••••••67", client_phone_hidden: true })}
        timezone="Asia/Almaty"
        busy={false}
        onStatus={noop}
      />,
    );
    expect(screen.getByText("+770••••••67")).toBeInTheDocument();
    expect(screen.getByText(/номер скрыт/)).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("в кабинете: без bookings:cancel нет «Отклонить», без bookings:write нет «Подтвердить»", async () => {
    mockApi(
      meRoute(meWith({ permissions: ["bookings:read", "bookings:write"] })),
      (c) => (c.path === "/admin/bookings" ? json(200, [booking()]) : undefined),
      refs,
    );
    renderAt("/admin");
    expect(await screen.findByRole("button", { name: "Подтвердить" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Отклонить" })).not.toBeInTheDocument();
  });

  it("только чтение: нет ни кнопок статуса, ни «+ Запись»", async () => {
    mockApi(
      meRoute(meWith({ permissions: ["bookings:read"] })),
      (c) => (c.path === "/admin/bookings" ? json(200, [booking()]) : undefined),
      refs,
    );
    renderAt("/admin");
    await screen.findByText("Болат");
    expect(screen.queryByRole("button", { name: "Подтвердить" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Отклонить" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Запись/ })).not.toBeInTheDocument();
  });

  it("только отмена: «Отклонить» есть, «Подтвердить» нет", async () => {
    mockApi(
      meRoute(meWith({ permissions: ["bookings:read", "bookings:cancel"] })),
      (c) => (c.path === "/admin/bookings" ? json(200, [booking()]) : undefined),
      refs,
    );
    renderAt("/admin");
    expect(await screen.findByRole("button", { name: "Отклонить" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Подтвердить" })).not.toBeInTheDocument();
  });

  it("скрытый номер в сетке записей приходит с сервера маской, а кабинет не пытается его раскрыть", async () => {
    mockApi(
      meRoute(meWith({ permissions: ["bookings:read"] })),
      (c) => (c.path === "/admin/bookings" ? json(200, [booking({ client_phone: "+770••••••67", client_phone_hidden: true })]) : undefined),
      refs,
    );
    renderAt("/admin");
    expect(await screen.findByText("+770••••••67")).toBeInTheDocument();
    expect(screen.queryByText(/1234567/)).not.toBeInTheDocument();
  });
});

describe("«Команда»: должность и права", () => {
  const member = (over: Partial<TeamUser>): TeamUser => ({
    id: "m1",
    full_name: "Руслан Мастер",
    phone: "+77025556677",
    role: "MASTER",
    is_active: true,
    company_id: null,
    organization_id: "a1",
    organization_name: "Denso Север",
    title: "Диагност",
    permissions: ["bookings:read", "bookings:write"],
    created_at: "2026-10-01T10:00:00Z",
    ...over,
  });
  const TEAM = (users: TeamUser[]): TeamResponse => ({ users, invites: [] });
  const team = (users: TeamUser[]): Handler => (c) => (c.method === "GET" && c.path === "/admin/team" ? json(200, TEAM(users)) : undefined);
  const ownerMe = meWith({ role: "OWNER", permissions: [...ALL_PERMISSIONS], user: { id: "owner1", full_name: "Владелец", phone: "+77020000001", role: "OWNER" } });

  const checkedLabels = (scope: HTMLElement) =>
    within(scope)
      .getAllByRole("checkbox")
      .filter((c) => (c as HTMLInputElement).checked)
      .map((c) => c.closest("label")?.querySelector("span > span")?.textContent);

  it("список показывает должность и права сотрудника", async () => {
    mockApi(meRoute(ownerMe), team([member({})]), refs);
    renderAt("/admin/team");
    expect(await screen.findByText(/Диагност · Denso Север/)).toBeInTheDocument();
    expect(screen.getByText("Видеть расписание, Создавать записи")).toBeInTheDocument();
  });

  it("шаблоны в один клик расставляют галочки, их можно донастроить", async () => {
    mockApi(meRoute(ownerMe), team([]), refs);
    const u = userEvent.setup();
    renderAt("/admin/team");
    await u.click(await screen.findByRole("button", { name: "Пригласить сотрудника" }));
    const dialog = await screen.findByRole("dialog");

    await u.click(within(dialog).getByRole("button", { name: "Администратор / Менеджер" }));
    expect(checkedLabels(dialog)).toEqual([
      "Видеть расписание", "Создавать записи", "Отменять записи", "Видеть телефоны клиентов",
      "Услуги и цены", "Посты и подъёмники", "График и перерывы",
    ]); // «Команда» администратору по шаблону не выдаётся

    await u.click(within(dialog).getByRole("button", { name: "Мастер / Механик" }));
    expect(checkedLabels(dialog)).toEqual(["Видеть расписание", "Создавать записи"]);

    await u.click(within(dialog).getByLabelText(/Видеть телефоны клиентов/));
    expect(checkedLabels(dialog)).toEqual(["Видеть расписание", "Создавать записи", "Видеть телефоны клиентов"]);
    // после ручной правки шаблон больше не подсвечен
    expect(within(dialog).getByRole("button", { name: "Мастер / Механик" })).toHaveAttribute("aria-pressed", "false");
  });

  it("приглашение уходит с должностью и выбранными правами; без единого права — не уходит", async () => {
    const calls = mockApi(
      meRoute(ownerMe),
      team([]),
      (c) => (c.method === "POST" && c.path === "/admin/team/invites" ? json(201, { id: "i1", invite_url: "https://x/invite/accept?token=T", expires_at: "2030-01-01T00:00:00Z" }) : undefined),
      refs,
    );
    const u = userEvent.setup();
    renderAt("/admin/team");
    await u.click(await screen.findByRole("button", { name: "Пригласить сотрудника" }));
    const dialog = await screen.findByRole("dialog");

    await u.type(within(dialog).getByLabelText(/Должность/), "  Мастер-приёмщик ");
    await u.click(within(dialog).getByLabelText(/Создавать записи/)); // снимаем
    await u.click(within(dialog).getByLabelText(/Видеть расписание/)); // снимаем: ничего не выбрано
    await u.click(within(dialog).getByRole("button", { name: "Создать ссылку" }));
    expect(await within(dialog).findByText("Выберите хотя бы одно право")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);

    await u.click(within(dialog).getByLabelText(/Видеть телефоны клиентов/));
    await u.click(within(dialog).getByLabelText(/Видеть расписание/));
    await u.click(within(dialog).getByRole("button", { name: "Создать ссылку" }));

    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      role: "MASTER",
      permissions: ["bookings:read", "clients:view_phone"],
      title: "Мастер-приёмщик",
      organization_id: "a1",
    }));
  });

  it("сотрудник с team:manage не может выдать то, чего нет у него самого: лишние чекбоксы отключены", async () => {
    const manager = meWith({ permissions: ["bookings:read", "bookings:write", "team:manage"] });
    mockApi(meRoute(manager), team([]), refs);
    const u = userEvent.setup();
    renderAt("/admin/team");
    await u.click(await screen.findByRole("button", { name: "Пригласить сотрудника" }));
    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getByLabelText(/Услуги и цены/)).toBeDisabled();
    expect(within(dialog).getByLabelText(/Видеть телефоны клиентов/)).toBeDisabled();
    expect(within(dialog).getByLabelText(/Создавать записи/)).toBeEnabled();
    // шаблон «Администратор» не выходит за его права
    await u.click(within(dialog).getByRole("button", { name: "Администратор / Менеджер" }));
    expect(checkedLabels(dialog)).toEqual(["Видеть расписание", "Создавать записи"]);
  });

  it("«Права»: окно редактирования присылает только должность и права", async () => {
    const calls = mockApi(
      meRoute(ownerMe),
      team([member({})]),
      (c) => (c.method === "PATCH" && c.path === "/admin/team/users/m1" ? json(200, member({ title: "Администратор" })) : undefined),
      refs,
    );
    const u = userEvent.setup();
    renderAt("/admin/team");

    await u.click(await screen.findByRole("button", { name: "Права: Руслан Мастер" }));
    const dialog = await screen.findByRole("dialog", { name: /Должность и права: Руслан Мастер/ });
    expect(within(dialog).getByLabelText(/Должность/)).toHaveValue("Диагност");
    expect(checkedLabels(dialog)).toEqual(["Видеть расписание", "Создавать записи"]);

    await u.clear(within(dialog).getByLabelText(/Должность/));
    await u.type(within(dialog).getByLabelText(/Должность/), "Администратор");
    await u.click(within(dialog).getByRole("button", { name: "Администратор / Менеджер" }));
    await u.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({
      title: "Администратор",
      permissions: ["bookings:read", "bookings:write", "bookings:cancel", "clients:view_phone", "services:manage", "bays:manage", "schedule:manage"],
    }));
  });

  it("у владельцев и у себя кнопки «Права» нет", async () => {
    mockApi(
      meRoute(ownerMe),
      team([
        member({ id: "owner1", full_name: "Владелец", role: "OWNER", organization_id: null, organization_name: null }),
        member({ id: "m1" }),
      ]),
      refs,
    );
    renderAt("/admin/team");
    await screen.findByText("Руслан Мастер");
    expect(screen.getAllByRole("button", { name: /^Права:/ })).toHaveLength(1);
  });
});

describe("профиль и привязка Telegram", () => {
  const LINK = { url: "https://t.me/autoslot_bot?start=ulink_TOKEN", expires_in_minutes: 15 };

  it("показывает кто вошёл и что разрешено", async () => {
    mockApi(meRoute(meWith({ permissions: ["bookings:read", "clients:view_phone"] })), refs, (c) => (c.path === "/admin/bookings" ? json(200, []) : undefined));
    renderAt("/admin/profile");
    expect(await screen.findByText("Айбек")).toBeInTheDocument();
    expect(screen.getByText("Диагност")).toBeInTheDocument();
    expect(screen.getByText("Видеть расписание")).toBeInTheDocument();
    expect(screen.getByText("Видеть телефоны клиентов")).toBeInTheDocument();
    expect(screen.queryByText("Услуги и цены")).not.toBeInTheDocument();
  });

  it("привязка: ссылка создаётся, показывается и открывается в Telegram", async () => {
    const calls = mockApi(
      meRoute(meWith({})),
      (c) => (c.method === "POST" && c.path === "/admin/auth/telegram-link" ? json(200, LINK) : undefined),
    );
    const u = userEvent.setup();
    renderAt("/admin/profile");

    expect(await screen.findByText("Telegram не привязан")).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Привязать Telegram" }));

    expect(await screen.findByText(LINK.url)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Открыть в Telegram/ })).toHaveAttribute("href", LINK.url);
    expect(screen.getByText(/действует 15 мин/)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("привязанный Telegram можно отвязать", async () => {
    const calls = mockApi(
      meRoute(meWith({ telegram_linked: true })),
      (c) => (c.method === "DELETE" && c.path === "/admin/auth/telegram-link" ? new Response(null, { status: 204 }) : undefined),
    );
    const u = userEvent.setup();
    renderAt("/admin/profile");

    expect(await screen.findByText("Telegram привязан")).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Отвязать" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
  });

  it("вход по ссылке из Telegram (без сотрудника) и режим поддержки: привязывать нечего", async () => {
    mockApi(meRoute(meWith({ user: null, role: "OWNER" })));
    renderAt("/admin/profile");
    expect(await screen.findByText(/привязывать нечего/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Привязать Telegram" })).not.toBeInTheDocument();
    cleanup();

    mockApi(meRoute(meWith({ impersonated: true })));
    renderAt("/admin/profile");
    expect(await screen.findByText(/В режиме поддержки привязать Telegram нельзя/)).toBeInTheDocument();
  });

  it("ошибка сервера при создании ссылки показывается, кнопка остаётся", async () => {
    mockApi(
      meRoute(meWith({})),
      (c) => (c.method === "POST" && c.path === "/admin/auth/telegram-link" ? json(409, { detail: "Не задан TELEGRAM_BOT_USERNAME", code: "conflict" }) : undefined),
    );
    const u = userEvent.setup();
    renderAt("/admin/profile");
    await u.click(await screen.findByRole("button", { name: "Привязать Telegram" }));
    expect(await screen.findByText(/Не задан TELEGRAM_BOT_USERNAME/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Привязать Telegram" })).toBeInTheDocument();
  });
});

describe("режим поддержки в кабинете", () => {
  it("плашка с именем владельца и ссылка «Профиль» в шапке", async () => {
    mockApi(
      meRoute(meWith({ impersonated: true, role: "OWNER", permissions: [...ALL_PERMISSIONS] })),
      (c) => (c.path === "/admin/bookings" ? json(200, []) : undefined),
      refs,
    );
    renderAt("/admin");
    expect(await screen.findByText(/Режим поддержки: вы вошли как Айбек/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Профиль" })).toHaveAttribute("href", "/admin/profile");
  });

  it("у обычной сессии плашки нет", async () => {
    mockApi(meRoute(meWith({})), (c) => (c.path === "/admin/bookings" ? json(200, []) : undefined), refs);
    renderAt("/admin");
    await screen.findByRole("heading", { name: /Сегодня/ });
    expect(screen.queryByText(/Режим поддержки/)).not.toBeInTheDocument();
  });

  it("публичная демо-сессия с лендинга: плашка «Демо-режим», а не режима поддержки", async () => {
    mockApi(
      meRoute(meWith({ impersonated: true, demo: true, role: "OWNER", permissions: [...ALL_PERMISSIONS] })),
      (c) => (c.path === "/admin/bookings" ? json(200, []) : undefined),
      refs,
    );
    renderAt("/admin");
    expect(await screen.findByText(/Демо-режим: изменение настроек СТО отключено/)).toBeInTheDocument();
    expect(screen.queryByText(/Режим поддержки/)).not.toBeInTheDocument();
  });

  it("sessionFromMe читает demo; у старого ответа без поля сессия не демо", () => {
    expect(sessionFromMe(meWith({ demo: true })).demo).toBe(true);
    expect(sessionFromMe(meWith({})).demo).toBe(false);
  });
});
