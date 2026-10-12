import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RequireRole } from "@/components/admin/RequireRole";
import { clearToken, getBranch, setBranch, setToken } from "@/lib/adminSession";
import AdminLayout from "@/pages/admin/AdminLayout";
import BookingsPage from "@/pages/admin/BookingsPage";
import TeamPage from "@/pages/admin/TeamPage";
import type { AdminMe, TeamResponse, TeamUser, UserRole } from "@/types";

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
      return json(404, { detail: `no mock for ${call.method} ${call.path}` });
    }),
  );
  return calls;
}

const A = { id: "a1", name: "Denso Север", slug: "denso-north" };
const B = { id: "b1", name: "Denso Юг", slug: "denso-south" };

const me = (branch: typeof A, role: UserRole, branches = [A, B], userId = "owner1"): AdminMe => ({
  id: branch.id,
  name: branch.name,
  slug: branch.slug,
  timezone: "Asia/Almaty",
  currency: "KZT",
  role,
  user: { id: userId, full_name: "Владелец", phone: "+77020000001", role },
  company: { id: "c1", name: "Denso Service" },
  branches,
});

/** /me отвечает активным филиалом по заголовку, как backend для владельца сети */
const meByHeader =
  (role: UserRole, branches = [A, B]): Handler =>
  (c) => {
    if (c.method !== "GET" || c.path !== "/admin/auth/me") return undefined;
    const wanted = c.headers["X-Organization-Id"];
    const active = branches.find((b) => b.id === wanted) ?? branches[0];
    return json(200, me(active, role, branches));
  };

const emptyDay: Handler = (c) =>
  c.method === "GET" && ["/admin/work-bays", "/admin/services", "/admin/bookings"].includes(c.path) ? json(200, []) : undefined;

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/login" element={<p>LOGIN PAGE</p>} />
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<BookingsPage />} />
          <Route path="services" element={<RequireRole section="services"><p>SERVICES PAGE</p></RequireRole>} />
          <Route path="team" element={<RequireRole section="team"><TeamPage /></RequireRole>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.unstubAllGlobals();
  clearToken();
  setToken("jwt-test");
});
afterEach(cleanup);

describe("переключатель филиалов", () => {
  it("у владельца сети с двумя филиалами в шапке селектор, выбор шлёт X-Organization-Id и меняет контекст", async () => {
    const calls = mockApi(meByHeader("OWNER"), emptyDay);
    const user = userEvent.setup();
    renderAt("/admin");

    const select = await screen.findByRole("combobox", { name: "Филиал" });
    expect(select).toHaveValue("a1");
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["Denso Север", "Denso Юг"]);

    await user.selectOptions(select, "b1");

    await waitFor(() => expect(screen.getByRole("combobox", { name: "Филиал" })).toHaveValue("b1"));
    expect(getBranch()).toBe("b1");
    const lastMe = calls.filter((c) => c.path === "/admin/auth/me").at(-1)!;
    expect(lastMe.headers["X-Organization-Id"]).toBe("b1");
    // раздел «Записи» перезапрошен уже в контексте нового филиала
    await waitFor(() => {
      const bookings = calls.filter((c) => c.path === "/admin/bookings");
      expect(bookings.at(-1)?.headers["X-Organization-Id"]).toBe("b1");
    });
  });

  it("выбранный раньше филиал восстанавливается из хранилища", async () => {
    setBranch("b1");
    mockApi(meByHeader("OWNER"), emptyDay);
    renderAt("/admin");
    expect(await screen.findByRole("combobox", { name: "Филиал" })).toHaveValue("b1");
  });

  it("филиал стал недоступен (403 forbidden_branch): выбор сбрасывается, открывается первый", async () => {
    setBranch("gone");
    mockApi(
      (c) =>
        c.path === "/admin/auth/me" && c.headers["X-Organization-Id"] === "gone"
          ? json(403, { detail: "Филиал недоступен", code: "forbidden_branch" })
          : undefined,
      meByHeader("OWNER"),
      emptyDay,
    );
    renderAt("/admin");

    expect(await screen.findByRole("combobox", { name: "Филиал" })).toHaveValue("a1");
    expect(getBranch()).toBeNull();
  });

  it("у сотрудника одного филиала селектора нет, виден только название", async () => {
    mockApi((c) => (c.path === "/admin/auth/me" ? json(200, me(A, "MANAGER", [A])) : undefined), emptyDay);
    renderAt("/admin");
    expect(await screen.findByText("Denso Север")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Филиал" })).not.toBeInTheDocument();
  });

  it("выход очищает и сессию, и выбор филиала", async () => {
    setBranch("b1");
    mockApi(meByHeader("OWNER"), emptyDay);
    const user = userEvent.setup();
    renderAt("/admin");

    await user.click(await screen.findByRole("button", { name: "Выйти" }));
    expect(getBranch()).toBeNull();
    expect(await screen.findByText("LOGIN PAGE")).toBeInTheDocument();
  });
});

describe("права по ролям в интерфейсе", () => {
  const navNames = () => screen.getAllByRole("link").map((l) => l.textContent);

  it("владелец видит все разделы, включая «Команду»", async () => {
    mockApi(meByHeader("OWNER"), emptyDay);
    renderAt("/admin");
    await screen.findByRole("heading", { name: /Сегодня/ });
    expect(navNames()).toEqual(expect.arrayContaining(["Записи", "Услуги", "Посты", "График", "Команда", "Настройки"]));
  });

  it("менеджер: записи, услуги, посты, график; без «Команды» и «Настроек»", async () => {
    mockApi(meByHeader("MANAGER", [A]), emptyDay);
    renderAt("/admin");
    await screen.findByRole("heading", { name: /Сегодня/ });
    expect(navNames()).toEqual(expect.arrayContaining(["Записи", "Услуги", "Посты", "График"]));
    expect(navNames()).not.toContain("Команда");
    expect(navNames()).not.toContain("Настройки");
  });

  it("мастер видит только «Записи»", async () => {
    mockApi(meByHeader("MASTER", [A]), emptyDay);
    renderAt("/admin");
    await screen.findByRole("heading", { name: /Сегодня/ });
    expect(screen.getByRole("link", { name: "Записи" })).toBeInTheDocument();
    for (const hidden of ["Услуги", "Посты", "График", "Команда", "Настройки"]) {
      expect(screen.queryByRole("link", { name: hidden })).not.toBeInTheDocument();
    }
  });

  it("мастер, открывший чужой раздел по ссылке, возвращается на «Записи»", async () => {
    mockApi(meByHeader("MASTER", [A]), emptyDay);
    renderAt("/admin/services");
    expect(await screen.findByRole("heading", { name: /Сегодня/ })).toBeInTheDocument();
    expect(screen.queryByText("SERVICES PAGE")).not.toBeInTheDocument();
  });

  it("менеджеру закрыта «Команда», но открыты услуги", async () => {
    mockApi(meByHeader("MANAGER", [A]), emptyDay);
    renderAt("/admin/team");
    expect(await screen.findByRole("heading", { name: /Сегодня/ })).toBeInTheDocument();
  });

  it("старый ответ /me без ролей читается как владелец одного СТО (вход через Telegram)", async () => {
    mockApi(
      (c) =>
        c.path === "/admin/auth/me"
          ? json(200, { id: "o1", name: "Nomad Auto", slug: "nomad-auto", timezone: "Asia/Almaty", currency: "KZT" })
          : undefined,
      emptyDay,
    );
    renderAt("/admin");
    await screen.findByRole("heading", { name: /Сегодня/ });
    for (const shown of ["Услуги", "Посты", "График", "Настройки"]) {
      expect(screen.getByRole("link", { name: shown })).toBeInTheDocument();
    }
  });
});

describe("раздел «Команда»", () => {
  const user = (over: Partial<TeamUser>): TeamUser => ({
    id: "u-x",
    full_name: "Сотрудник",
    phone: "+77021112233",
    role: "MASTER",
    is_active: true,
    company_id: "c1",
    organization_id: "a1",
    organization_name: "Denso Север",
    created_at: "2026-10-01T10:00:00Z",
    ...over,
  });
  const TEAM: TeamResponse = {
    users: [
      user({ id: "owner1", full_name: "Владелец сети", role: "OWNER", organization_id: null, organization_name: null }),
      user({ id: "m1", full_name: "Руслан Мастер" }),
      user({ id: "g1", full_name: "Уволенный Гарик", is_active: false, role: "MANAGER", organization_name: "Denso Юг" }),
    ],
    invites: [
      {
        id: "i1",
        role: "MANAGER",
        company_id: "c1",
        organization_id: "b1",
        organization_name: "Denso Юг",
        phone: "+77025556677",
        full_name: null,
        expires_at: "2030-01-01T10:00:00Z",
        created_at: "2026-10-01T10:00:00Z",
      },
    ],
  };
  const teamRoute: Handler = (c) => (c.method === "GET" && c.path === "/admin/team" ? json(200, TEAM) : undefined);

  it("показывает сотрудников и приглашения; себя и владельцев уволить нельзя", async () => {
    mockApi(meByHeader("OWNER"), teamRoute, emptyDay);
    renderAt("/admin/team");

    expect(await screen.findByText("Руслан Мастер")).toBeInTheDocument();
    expect(screen.getByText(/Владелец сети/)).toBeInTheDocument();
    expect(screen.getByText("(Это вы)")).toBeInTheDocument();
    expect(screen.getByText("Ожидают регистрации")).toBeInTheDocument();
    const dismiss = screen.getAllByRole("button", { name: "Уволить" });
    expect(dismiss).toHaveLength(1); // только мастер: владельцу сети и самому себе кнопки нет
    expect(screen.getByRole("button", { name: "Восстановить" })).toBeInTheDocument();
  });

  it("увольнение требует подтверждения и шлёт is_active=false", async () => {
    const calls = mockApi(
      meByHeader("OWNER"),
      teamRoute,
      (c) => (c.method === "PATCH" && c.path === "/admin/team/users/m1" ? json(200, user({ id: "m1", is_active: false })) : undefined),
      emptyDay,
    );
    const u = userEvent.setup();
    renderAt("/admin/team");

    await u.click(await screen.findByRole("button", { name: "Уволить" }));
    expect(screen.getByText(/Уволить Руслан Мастер\? Доступ закроется сразу/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
    await u.click(screen.getByRole("button", { name: "Да" }));

    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ is_active: false }));
  });

  it("«Нет» отменяет увольнение без запроса", async () => {
    const calls = mockApi(meByHeader("OWNER"), teamRoute, emptyDay);
    const u = userEvent.setup();
    renderAt("/admin/team");

    await u.click(await screen.findByRole("button", { name: "Уволить" }));
    await u.click(screen.getByRole("button", { name: "Нет" }));

    expect(screen.queryByText(/Доступ закроется сразу/)).not.toBeInTheDocument();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("уволенного можно восстановить", async () => {
    const calls = mockApi(
      meByHeader("OWNER"),
      teamRoute,
      (c) => (c.method === "PATCH" && c.path === "/admin/team/users/g1" ? json(200, user({ id: "g1" })) : undefined),
      emptyDay,
    );
    const u = userEvent.setup();
    renderAt("/admin/team");

    await u.click(await screen.findByRole("button", { name: "Восстановить" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ is_active: true }));
  });

  it("отзывает приглашение", async () => {
    const calls = mockApi(
      meByHeader("OWNER"),
      teamRoute,
      (c) => (c.method === "DELETE" && c.path === "/admin/team/invites/i1" ? new Response(null, { status: 204 }) : undefined),
      emptyDay,
    );
    const u = userEvent.setup();
    renderAt("/admin/team");

    await u.click(await screen.findByRole("button", { name: "Отозвать приглашение" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.path === "/admin/team/invites/i1")).toBe(true));
  });

  it("приглашение: шаблон, филиал, телефон → ссылка показывается один раз", async () => {
    const calls = mockApi(
      meByHeader("OWNER"),
      teamRoute,
      (c) =>
        c.method === "POST" && c.path === "/admin/team/invites"
          ? json(201, { id: "i2", invite_url: "https://autoslot.kz/invite/accept?token=SECRET-TOKEN", expires_at: "2030-01-01T10:00:00Z" })
          : undefined,
      emptyDay,
    );
    const u = userEvent.setup();
    renderAt("/admin/team");

    await u.click(await screen.findByRole("button", { name: "Пригласить сотрудника" }));
    const dialog = await screen.findByRole("dialog");
    await u.click(within(dialog).getByRole("button", { name: "Администратор / Менеджер" }));
    await u.selectOptions(within(dialog).getByLabelText("Филиал"), "b1");
    await u.type(within(dialog).getByLabelText(/Телефон/), "7025556677");
    await u.click(within(dialog).getByRole("button", { name: "Создать ссылку" }));

    const post = await waitFor(() => {
      const c = calls.find((x) => x.method === "POST");
      expect(c).toBeDefined();
      return c!;
    });
    expect(post.body).toEqual({
      role: "MANAGER",
      permissions: [
        "bookings:read", "bookings:write", "bookings:cancel", "clients:view_phone",
        "services:manage", "bays:manage", "schedule:manage",
      ],
      organization_id: "b1",
      phone: "+77025556677",
    });
    expect(await screen.findByText("https://autoslot.kz/invite/accept?token=SECRET-TOKEN")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Копировать/ })).toBeInTheDocument();
  });

  it("в окне приглашения по умолчанию применён шаблон «Мастер»: только чтение и запись, без телефонов и настроек", async () => {
    mockApi(meByHeader("OWNER"), teamRoute, emptyDay);
    const u = userEvent.setup();
    renderAt("/admin/team");

    await u.click(await screen.findByRole("button", { name: "Пригласить сотрудника" }));
    const dialog = await screen.findByRole("dialog");
    const checked = within(dialog).getAllByRole("checkbox").filter((c) => (c as HTMLInputElement).checked);
    expect(checked.map((c) => c.closest("label")?.textContent)).toEqual([
      expect.stringContaining("Видеть расписание"),
      expect.stringContaining("Создавать записи"),
    ]);
    expect(within(dialog).getByRole("button", { name: "Мастер / Механик" })).toHaveAttribute("aria-pressed", "true");
    // роли «Владелец» среди вариантов нет вовсе: роль выводится из выбранных прав
    expect(within(dialog).queryByText("Владелец")).not.toBeInTheDocument();
  });

  it("неполный телефон в приглашении не отправляется", async () => {
    const calls = mockApi(meByHeader("OWNER"), teamRoute, emptyDay);
    const u = userEvent.setup();
    renderAt("/admin/team");

    await u.click(await screen.findByRole("button", { name: "Пригласить сотрудника" }));
    const dialog = await screen.findByRole("dialog");
    await u.type(within(dialog).getByLabelText(/Телефон/), "702");
    await u.click(within(dialog).getByRole("button", { name: "Создать ссылку" }));

    expect(await within(dialog).findByText(/Введите номер полностью/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });
});
