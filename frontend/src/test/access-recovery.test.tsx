import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RequireRole } from "@/components/admin/RequireRole";
import { ToastProvider } from "@/components/ui/Toast";
import { clearToken, setToken } from "@/lib/adminSession";
import ResetPasswordPage from "@/pages/ResetPasswordPage";
import SuperadminPage from "@/pages/SuperadminPage";
import AdminLayout from "@/pages/admin/AdminLayout";
import LoginPage from "@/pages/admin/LoginPage";
import TeamPage from "@/pages/admin/TeamPage";
import type { AdminMe, SuperadminAccounts, SuperadminOrgListItem, TeamResponse } from "@/types";

/* Раздел 29: приглашения (скопировать / новая ссылка / отозвать), сброс пароля, удаление сотрудника,
   «Забыли пароль?», страница нового пароля и вкладка суперадмина «Пользователи и доступы». */

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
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
      if (call.method === "GET" && call.path === "/public-config") return json(200, { telegram_bot_username: "autoslot_bot" });
      return json(404, { detail: `no mock for ${call.method} ${call.path}` });
    }),
  );
  return calls;
}

const on = (method: string, path: string, respond: () => Response): Handler => (c) =>
  c.method === method && c.path === path ? respond() : undefined;

const EXPIRES = "2030-01-01T10:00:00Z";
const INVITE_URL = "https://autoslot.kz/invite/accept?token=INVITE-1";
const RESET_URL = "https://autoslot.kz/auth/reset-password?token=RESET-1";

beforeEach(() => {
  vi.unstubAllGlobals();
  clearToken();
});
afterEach(cleanup);

// ───────────────────────────── кабинет владельца: «Команда» ─────────────────────────────

const ME: AdminMe = {
  id: "o1",
  name: "Nomad Auto",
  slug: "nomad-auto",
  timezone: "Asia/Almaty",
  currency: "KZT",
  role: "OWNER",
  user: { id: "owner1", full_name: "Владелец", phone: "+77020000001", role: "OWNER" },
  company: null,
  branches: [{ id: "o1", name: "Nomad Auto", slug: "nomad-auto" }],
};

const staff = (over: Partial<TeamResponse["users"][number]> = {}): TeamResponse["users"][number] => ({
  id: "u2",
  full_name: "Айбек Мастер",
  phone: "+77021112233",
  role: "MASTER",
  is_active: true,
  company_id: null,
  organization_id: "o1",
  organization_name: "Nomad Auto",
  permissions: ["bookings:read"],
  created_at: "2026-10-07T10:00:00Z",
  ...over,
});

const invite = (over: Partial<TeamResponse["invites"][number]> = {}): TeamResponse["invites"][number] => ({
  id: "i1",
  role: "MASTER",
  company_id: null,
  organization_id: "o1",
  organization_name: "Nomad Auto",
  phone: null,
  full_name: "Новый Мастер",
  permissions: ["bookings:read"],
  expires_at: EXPIRES,
  created_at: "2026-10-08T10:00:00Z",
  ...over,
});

/** /admin/team отвечает текущим состоянием: после удаления или отзыва строка исчезает, как на сервере */
function teamApi(initial: TeamResponse, ...extra: Handler[]) {
  let team = initial;
  return mockApi(
    on("GET", "/admin/auth/me", () => json(200, ME)),
    ...extra,
    (c) => {
      if (c.method === "DELETE" && c.path.startsWith("/admin/team/users/")) {
        team = { ...team, users: team.users.filter((u) => !c.path.endsWith(u.id)) };
        return noContent();
      }
      if (c.method === "DELETE" && c.path.startsWith("/admin/team/invites/")) {
        team = { ...team, invites: team.invites.filter((i) => !c.path.endsWith(i.id)) };
        return noContent();
      }
      return c.method === "GET" && c.path === "/admin/team" ? json(200, team) : undefined;
    },
  );
}

function renderTeam() {
  setToken("jwt-test");
  const u = userEvent.setup();
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={["/admin/team"]}>
        <Routes>
          <Route path="/admin/login" element={<p>LOGIN PAGE</p>} />
          <Route path="/admin" element={<AdminLayout />}>
            <Route path="team" element={<RequireRole section="team"><TeamPage /></RequireRole>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );
  return u;
}

type User = ReturnType<typeof userEvent.setup>;

async function pick(u: User, menu: string, item: string) {
  await u.click(await screen.findByRole("button", { name: menu }));
  await u.click(await screen.findByRole("menuitem", { name: item }));
}

describe("команда: приглашения в ожидании", () => {
  it("у приглашения три действия: скопировать ссылку, сгенерировать новую, отозвать", async () => {
    teamApi({ users: [], invites: [invite()] });
    renderTeam();

    const row = (await screen.findByText("Новый Мастер")).closest("li")!;
    expect(within(row).getByRole("button", { name: "Скопировать ссылку" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Сгенерировать новую ссылку" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Отозвать приглашение" })).toBeInTheDocument();
  });

  it("«Скопировать ссылку» берёт ссылку с сервера и кладёт её в буфер обмена", async () => {
    const calls = teamApi(
      { users: [], invites: [invite()] },
      on("GET", "/admin/team/invites/i1/link", () => json(200, { invite_url: INVITE_URL, expires_at: EXPIRES })),
    );
    const u = renderTeam();
    const write = vi.spyOn(navigator.clipboard, "writeText");

    await u.click(await screen.findByRole("button", { name: "Скопировать ссылку" }));

    await waitFor(() => expect(write).toHaveBeenCalledWith(INVITE_URL));
    expect(await screen.findByText("Ссылка скопирована")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "GET" && c.path === "/admin/team/invites/i1/link")).toBe(true);
  });

  it("буфер недоступен — ссылка показывается в окне, чтобы скопировать вручную", async () => {
    teamApi(
      { users: [], invites: [invite()] },
      on("GET", "/admin/team/invites/i1/link", () => json(200, { invite_url: INVITE_URL, expires_at: EXPIRES })),
    );
    const u = renderTeam();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    document.execCommand = vi.fn(() => false);

    await u.click(await screen.findByRole("button", { name: "Скопировать ссылку" }));

    const dialog = await screen.findByRole("dialog", { name: "Ссылка приглашения" });
    expect(within(dialog).getByText(INVITE_URL)).toBeInTheDocument();
  });

  it("старое приглашение (409): подсказка сгенерировать новую ссылку", async () => {
    teamApi(
      { users: [], invites: [invite()] },
      on("GET", "/admin/team/invites/i1/link", () => json(409, { detail: "Эту ссылку восстановить нельзя", code: "conflict" })),
    );
    const u = renderTeam();

    await u.click(await screen.findByRole("button", { name: "Скопировать ссылку" }));

    expect(await screen.findByText(/показать повторно нельзя.*Сгенерировать новую ссылку/)).toBeInTheDocument();
  });

  it("«Сгенерировать новую ссылку» показывает новую ссылку и предупреждает, что прежняя не работает", async () => {
    const calls = teamApi(
      { users: [], invites: [invite()] },
      on("POST", "/admin/team/invites/i1/reissue", () => json(201, { id: "i2", invite_url: INVITE_URL, expires_at: EXPIRES })),
    );
    const u = renderTeam();

    await u.click(await screen.findByRole("button", { name: "Сгенерировать новую ссылку" }));

    const dialog = await screen.findByRole("dialog", { name: "Новая ссылка приглашения" });
    expect(within(dialog).getByText(INVITE_URL)).toBeInTheDocument();
    expect(within(dialog).getByText(/Прежняя ссылка больше не работает/)).toBeInTheDocument();
    // список перечитан: у приглашения теперь новый id
    await waitFor(() => expect(calls.filter((c) => c.method === "GET" && c.path === "/admin/team").length).toBeGreaterThanOrEqual(2));
  });

  it("«Отозвать приглашение» удаляет его из списка", async () => {
    const calls = teamApi({ users: [], invites: [invite()] });
    const u = renderTeam();

    await u.click(await screen.findByRole("button", { name: "Отозвать приглашение" }));

    await waitFor(() => expect(screen.queryByText("Новый Мастер")).not.toBeInTheDocument());
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/admin/team/invites/i1")).toBe(true);
  });

  it("у приглашения владельца ссылку кабинет не показывает — только отзыв", async () => {
    teamApi({ users: [], invites: [invite({ role: "OWNER", full_name: "Будущий Владелец" })] });
    renderTeam();

    const row = (await screen.findByText("Будущий Владелец")).closest("li")!;
    expect(within(row).queryByRole("button", { name: "Скопировать ссылку" })).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Сгенерировать новую ссылку" })).not.toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Отозвать приглашение" })).toBeInTheDocument();
  });
});

describe("команда: сброс пароля и удаление сотрудника", () => {
  it("«Сбросить пароль» показывает одноразовую ссылку для передачи сотруднику", async () => {
    const calls = teamApi(
      { users: [staff()], invites: [] },
      on("POST", "/admin/team/users/u2/reset-password-link", () => json(201, { reset_url: RESET_URL, expires_at: EXPIRES })),
    );
    const u = renderTeam();

    await pick(u, "Действия: Айбек Мастер", "Сбросить пароль");

    const dialog = await screen.findByRole("dialog", { name: "Сброс пароля: Айбек Мастер" });
    expect(within(dialog).getByText(RESET_URL)).toBeInTheDocument();
    expect(within(dialog).getByText(/Передайте ссылку сотруднику лично/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Копировать ссылку" })).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/admin/team/users/u2/reset-password-link")?.method).toBe("POST");
  });

  it("удаление спрашивает подтверждение, напоминает про «Уволить» и убирает сотрудника из списка", async () => {
    const calls = teamApi({ users: [staff()], invites: [] });
    const u = renderTeam();

    await pick(u, "Действия: Айбек Мастер", "Удалить сотрудника…");
    const dialog = await screen.findByRole("dialog", { name: "Удалить Айбек Мастер?" });
    expect(within(dialog).getByText(/Записи клиентов и история остаются/)).toBeInTheDocument();
    expect(within(dialog).getByText(/используйте «Уволить»/)).toBeInTheDocument();
    // до подтверждения ничего не удалено
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);

    await u.click(within(dialog).getByRole("button", { name: "Удалить навсегда" }));

    await waitFor(() => expect(screen.queryByText("Айбек Мастер")).not.toBeInTheDocument());
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/admin/team/users/u2")).toBe(true);
    expect(await screen.findByText("Айбек Мастер удалён")).toBeInTheDocument();
  });

  it("«Отмена» в окне удаления ничего не удаляет", async () => {
    const calls = teamApi({ users: [staff()], invites: [] });
    const u = renderTeam();

    await pick(u, "Действия: Айбек Мастер", "Удалить сотрудника…");
    await u.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Отмена" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText("Айбек Мастер")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("ошибка сервера при удалении остаётся в окне", async () => {
    teamApi(
      { users: [staff()], invites: [] },
      on("DELETE", "/admin/team/users/u2", () => json(403, { detail: "Нельзя выдать права, которых нет у вас", code: "forbidden" })),
    );
    const u = renderTeam();

    await pick(u, "Действия: Айбек Мастер", "Удалить сотрудника…");
    const dialog = await screen.findByRole("dialog");
    await u.click(within(dialog).getByRole("button", { name: "Удалить навсегда" }));

    expect(await within(dialog).findByText(/Нельзя выдать права/)).toBeInTheDocument();
    expect(screen.getByText("Айбек Мастер")).toBeInTheDocument();
  });

  it("уволенного можно удалить, но не сбросить ему пароль; у владельца и у себя меню нет", async () => {
    teamApi({
      users: [
        staff({ id: "owner1", full_name: "Владелец", role: "OWNER" }),
        staff({ id: "u3", full_name: "Бывший Мастер", is_active: false }),
      ],
      invites: [],
    });
    const u = renderTeam();

    await u.click(await screen.findByRole("button", { name: "Действия: Бывший Мастер" }));
    expect(screen.getByRole("menuitem", { name: "Удалить сотрудника…" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Сбросить пароль" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Действия: Владелец" })).not.toBeInTheDocument();
  });
});

// ───────────────────────────── «Забыли пароль?» и страница нового пароля ─────────────────────────────

const NEUTRAL = "Если к номеру привязан Telegram, бот отправил ссылку. Не пришла — обратитесь к владельцу СТО или администратору";

function renderAuth(path: string) {
  const u = userEvent.setup();
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/login" element={<LoginPage />} />
        <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
      </Routes>
    </MemoryRouter>,
  );
  return u;
}

describe("вход: «Забыли пароль?»", () => {
  it("отправляет номер в E.164 и показывает нейтральный ответ сервера", async () => {
    const calls = mockApi(on("POST", "/admin/auth/forgot-password", () => json(200, { message: NEUTRAL })));
    const u = renderAuth("/admin/login");

    await u.type(await screen.findByLabelText("Телефон"), "7021112233");
    await u.click(screen.getByRole("button", { name: "Забыли пароль?" }));
    const panel = screen.getByRole("region", { name: "Восстановление пароля" });
    // подсказка для тех, у кого Telegram не привязан, видна сразу
    expect(within(panel).getByText(/Обратитесь к владельцу вашего СТО или администратору/)).toBeInTheDocument();

    await u.click(within(panel).getByRole("button", { name: "Отправить ссылку в Telegram" }));

    expect(await within(panel).findByText(NEUTRAL)).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/admin/auth/forgot-password")?.body).toEqual({ phone: "+77021112233" });
    // повторно отправить из той же формы нельзя: кнопки больше нет
    expect(within(panel).queryByRole("button", { name: "Отправить ссылку в Telegram" })).not.toBeInTheDocument();
  });

  it("без номера запрос не уходит: просит ввести телефон", async () => {
    const calls = mockApi();
    const u = renderAuth("/admin/login");

    await u.click(await screen.findByRole("button", { name: "Забыли пароль?" }));
    await u.click(screen.getByRole("button", { name: "Отправить ссылку в Telegram" }));

    expect(await screen.findByText("Введите номер телефона полностью")).toBeInTheDocument();
    expect(calls.some((c) => c.path === "/admin/auth/forgot-password")).toBe(false);
  });

  it("лимит запросов (429) показывается с числом секунд", async () => {
    mockApi(
      on("POST", "/admin/auth/forgot-password", () =>
        json(429, { detail: "Слишком много запросов", code: "rate_limited" }, { "Retry-After": "42" }),
      ),
    );
    const u = renderAuth("/admin/login");

    await u.type(await screen.findByLabelText("Телефон"), "7021112233");
    await u.click(screen.getByRole("button", { name: "Забыли пароль?" }));
    await u.click(screen.getByRole("button", { name: "Отправить ссылку в Telegram" }));

    expect(await screen.findByText(/Слишком много попыток. Повторите через 42 с/)).toBeInTheDocument();
  });
});

describe("страница нового пароля", () => {
  const preview = on("POST", "/admin/auth/reset-password/preview", () => json(200, { full_name: "Айбек Мастер" }));

  it("показывает, чей пароль меняется, сохраняет его и ведёт на вход с подтверждением", async () => {
    const calls = mockApi(preview, on("POST", "/admin/auth/reset-password", noContent));
    const u = renderAuth("/auth/reset-password?token=RESET-TOKEN-1");

    expect(await screen.findByText(/Задайте новый пароль для Айбек Мастер/)).toBeInTheDocument();
    expect(calls[0]).toMatchObject({ path: "/admin/auth/reset-password/preview", body: { token: "RESET-TOKEN-1" } });
    await u.type(screen.getByLabelText("Новый пароль"), "brand-new-pass-2");
    await u.type(screen.getByLabelText("Повторите пароль"), "brand-new-pass-2");
    await u.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    expect(await screen.findByText("Пароль изменён. Войдите с новым паролем.")).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/admin/auth/reset-password")?.body).toEqual({
      token: "RESET-TOKEN-1",
      password: "brand-new-pass-2",
    });
  });

  it("короткий пароль и несовпадение не отправляются", async () => {
    const calls = mockApi(preview);
    const u = renderAuth("/auth/reset-password?token=RESET-TOKEN-1");

    await u.type(await screen.findByLabelText("Новый пароль"), "short");
    await u.click(screen.getByRole("button", { name: "Сохранить пароль" }));
    expect(await screen.findByText("Пароль — не короче 8 символов")).toBeInTheDocument();

    await u.clear(screen.getByLabelText("Новый пароль"));
    await u.type(screen.getByLabelText("Новый пароль"), "brand-new-pass-2");
    await u.type(screen.getByLabelText("Повторите пароль"), "brand-new-pass-3");
    await u.click(screen.getByRole("button", { name: "Сохранить пароль" }));
    expect(await screen.findByText("Пароли не совпадают")).toBeInTheDocument();
    expect(calls.some((c) => c.path === "/admin/auth/reset-password")).toBe(false);
  });

  it("недействительная ссылка: объяснение и путь ко входу", async () => {
    mockApi(on("POST", "/admin/auth/reset-password/preview", () => json(404, { detail: "нет", code: "invalid_reset_link" })));
    renderAuth("/auth/reset-password?token=RESET-TOKEN-1");

    expect(await screen.findByRole("heading", { name: "Ссылка сброса недействительна" })).toBeInTheDocument();
    expect(screen.getByText(/Попросите владельца СТО или администратора прислать новую/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Вернуться ко входу" })).toHaveAttribute("href", "/admin/login");
  });

  it("без токена в адресе запросов нет", async () => {
    const calls = mockApi();
    renderAuth("/auth/reset-password");

    expect(await screen.findByText(/В ссылке нет токена/)).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it("ссылку использовали, пока форма была открыта (404 при сохранении)", async () => {
    mockApi(preview, on("POST", "/admin/auth/reset-password", () => json(404, { detail: "нет", code: "invalid_reset_link" })));
    const u = renderAuth("/auth/reset-password?token=RESET-TOKEN-1");

    await u.type(await screen.findByLabelText("Новый пароль"), "brand-new-pass-2");
    await u.type(screen.getByLabelText("Повторите пароль"), "brand-new-pass-2");
    await u.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    expect(await screen.findByRole("heading", { name: "Ссылка сброса недействительна" })).toBeInTheDocument();
  });
});

// ───────────────────────────── суперадмин: «Пользователи и доступы» ─────────────────────────────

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
    { ...staff({ id: "u1", full_name: "Нурлан Владелец", role: "OWNER", phone: "+77023334455", organization_name: "Нур Авто", telegram_linked: true }) },
    { ...staff({ id: "u2", full_name: "Айбек Мастер", organization_name: "Нур Авто", is_active: false }) },
  ],
  invites: [
    { ...invite({ id: "i1", full_name: "Ждущий", organization_name: "Нур Авто" }), status: "pending" },
    { ...invite({ id: "i2", full_name: "Опоздавший", organization_name: "Нур Авто" }), status: "expired" },
  ],
};

/** /superadmin/users отвечает текущим состоянием и запоминает фильтры каждого запроса */
function superadminApi(...extra: Handler[]) {
  let accounts = ACCOUNTS;
  return mockApi(
    on("GET", "/superadmin/organizations", () => json(200, [ORG])),
    on("GET", "/superadmin/companies", () => json(200, [])),
    ...extra,
    (c) => {
      if (c.method === "DELETE" && /^\/superadmin\/users\/[^/]+$/.test(c.path)) {
        accounts = { ...accounts, users: accounts.users.filter((u) => !c.path.endsWith(u.id)) };
        return noContent();
      }
      if (c.method === "PATCH" && c.path.startsWith("/superadmin/users/")) {
        accounts = { ...accounts, users: accounts.users.map((u) => (c.path.endsWith(u.id) ? { ...u, ...c.body } : u)) };
        return json(200, accounts.users.find((u) => c.path.endsWith(u.id)));
      }
      return c.method === "GET" && c.path === "/superadmin/users" ? json(200, accounts) : undefined;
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

describe("суперадмин: пользователи и доступы", () => {
  it("список аккаунтов со статусами и приглашения с пометкой просроченных", async () => {
    superadminApi();
    await openUsers();

    const owner = screen.getByText("Нурлан Владелец").closest("li")!;
    expect(within(owner).getByText("Telegram привязан")).toBeInTheDocument();
    const master = screen.getByText("Айбек Мастер").closest("li")!;
    expect(within(master).getByText("Отключён")).toBeInTheDocument();

    const invites = screen.getByRole("list", { name: "Приглашения" });
    expect(within(within(invites).getByText("Ждущий").closest("li")!).getByText("Ожидает регистрации")).toBeInTheDocument();
    expect(within(within(invites).getByText("Опоздавший").closest("li")!).getByText("Срок истёк")).toBeInTheDocument();
  });

  it("фильтры по роли, СТО, активности и поиск уходят на сервер", async () => {
    const calls = superadminApi();
    const u = await openUsers();
    const last = () => calls.filter((c) => c.path === "/superadmin/users").at(-1)!.query;
    expect([...last().keys()]).toEqual([]);

    await u.selectOptions(screen.getByRole("combobox", { name: "Роль" }), "MASTER");
    await waitFor(() => expect(last().get("role")).toBe("MASTER"));
    await u.selectOptions(screen.getByRole("combobox", { name: "СТО" }), "o1");
    await waitFor(() => expect(last().get("organization_id")).toBe("o1"));
    await u.selectOptions(screen.getByRole("combobox", { name: "Активность" }), "false");
    await waitFor(() => expect(last().get("is_active")).toBe("false"));
    await u.type(screen.getByRole("textbox", { name: "Поиск по пользователям" }), "айбек");
    await waitFor(() => expect(last().get("q")).toBe("айбек"));
    expect(last().get("role")).toBe("MASTER");
  });

  it("ссылка сброса пароля показывается в окне", async () => {
    const calls = superadminApi(
      on("POST", "/superadmin/users/u1/reset-password-link", () => json(201, { reset_url: RESET_URL, expires_at: EXPIRES })),
    );
    const u = await openUsers();

    await pick(u, "Действия: Нурлан Владелец", "Ссылка сброса пароля");

    const dialog = await screen.findByRole("dialog", { name: "Сброс пароля: Нурлан Владелец" });
    expect(within(dialog).getByText(RESET_URL)).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST" && c.path === "/superadmin/users/u1/reset-password-link")).toBe(true);
  });

  it("«Разлогинить» закрывает сессии и сообщает об этом", async () => {
    const calls = superadminApi(on("POST", "/superadmin/users/u1/revoke-sessions", noContent));
    const u = await openUsers();

    await u.click(screen.getByRole("button", { name: "Действия: Нурлан Владелец" }));
    await u.click(screen.getByRole("menuitem", { name: /Разлогинить/ }));

    expect(await screen.findByText("Нурлан Владелец: все сессии закрыты")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST" && c.path === "/superadmin/users/u1/revoke-sessions")).toBe(true);
  });

  it("сброс привязки Telegram доступен только тем, у кого она есть", async () => {
    const calls = superadminApi(on("DELETE", "/superadmin/users/u1/telegram", noContent));
    const u = await openUsers();

    await u.click(screen.getByRole("button", { name: "Действия: Айбек Мастер" }));
    const disabled = screen.getByRole("menuitem", { name: /Сбросить привязку Telegram/ });
    expect(disabled).toHaveAttribute("aria-disabled", "true");
    expect(within(disabled).getByText("Telegram не привязан")).toBeInTheDocument();
    await u.keyboard("{Escape}");

    await u.click(screen.getByRole("button", { name: "Действия: Нурлан Владелец" }));
    await u.click(screen.getByRole("menuitem", { name: /Сбросить привязку Telegram/ }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.path === "/superadmin/users/u1/telegram")).toBe(true));
  });

  it("отключённого можно включить, а сбросить ему пароль нельзя", async () => {
    const calls = superadminApi();
    const u = await openUsers();

    await u.click(screen.getByRole("button", { name: "Действия: Айбек Мастер" }));
    expect(screen.getByRole("menuitem", { name: /Ссылка сброса пароля/ })).toHaveAttribute("aria-disabled", "true");
    await u.click(screen.getByRole("menuitem", { name: "Включить" }));

    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ is_active: true }));
    await waitFor(() => expect(within(screen.getByText("Айбек Мастер").closest("li")!).queryByText("Отключён")).not.toBeInTheDocument());
  });

  it("удаление требует ввести имя; владельца — с предупреждением", async () => {
    const calls = superadminApi();
    const u = await openUsers();

    await pick(u, "Действия: Нурлан Владелец", "Удалить…");
    const dialog = await screen.findByRole("dialog", { name: "Удалить пользователя: Нурлан Владелец" });
    expect(within(dialog).getByText(/Это владелец/)).toBeInTheDocument();
    const confirm = within(dialog).getByRole("button", { name: "Удалить навсегда" });
    expect(confirm).toBeDisabled();

    await u.type(within(dialog).getByRole("textbox"), "нурлан владелец");
    expect(confirm).toBeEnabled();
    await u.click(confirm);

    await waitFor(() => expect(screen.queryByText("Нурлан Владелец")).not.toBeInTheDocument());
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/superadmin/users/u1")).toBe(true);
  });

  it("приглашения: ссылка живого, перевыпуск просроченного, отзыв", async () => {
    const calls = superadminApi(
      on("GET", "/superadmin/invites/i1/link", () => json(200, { invite_url: INVITE_URL, expires_at: EXPIRES })),
      on("POST", "/superadmin/invites/i2/reissue", () => json(201, { id: "i3", invite_url: INVITE_URL, expires_at: EXPIRES })),
      on("DELETE", "/superadmin/invites/i1", noContent),
    );
    const u = await openUsers();

    await pick(u, "Действия: приглашение Ждущий", "Скопировать ссылку");
    expect(within(await screen.findByRole("dialog", { name: "Приглашение: Ждущий" })).getByText(INVITE_URL)).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Готово" }));

    await u.click(screen.getByRole("button", { name: "Действия: приглашение Опоздавший" }));
    expect(screen.getByRole("menuitem", { name: /Скопировать ссылку/ })).toHaveAttribute("aria-disabled", "true");
    await u.click(screen.getByRole("menuitem", { name: "Перевыпустить" }));
    expect(await screen.findByRole("dialog", { name: "Новое приглашение: Опоздавший" })).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Готово" }));

    await pick(u, "Действия: приглашение Ждущий", "Отозвать приглашение");
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.path === "/superadmin/invites/i1")).toBe(true));
  });

  it("ошибка загрузки списка: сообщение и «Повторить»", async () => {
    let fail = true;
    const calls = superadminApi((c) =>
      c.method === "GET" && c.path === "/superadmin/users" && fail ? json(500, { detail: "Internal Server Error" }) : undefined,
    );
    const u = userEvent.setup();
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={["/superadmin"]}>
          <Routes>
            <Route path="/superadmin" element={<SuperadminPage />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>,
    );
    await u.click(await screen.findByRole("tab", { name: "Пользователи и доступы" }));

    expect(await screen.findByText(/Сервер временно недоступен/)).toBeInTheDocument();
    fail = false;
    await u.click(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByText("Нурлан Владелец")).toBeInTheDocument();
    expect(calls.filter((c) => c.path === "/superadmin/users").length).toBeGreaterThanOrEqual(2);
  });
});
