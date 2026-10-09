import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SuperadminPage from "@/pages/SuperadminPage";
import type { SuperadminCompany, SuperadminCompanyDetail, SuperadminOrgListItem } from "@/types";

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

const org = (over: Partial<SuperadminOrgListItem>): SuperadminOrgListItem => ({
  id: "o1",
  name: "Одиночное СТО",
  slug: "solo-sto",
  phone: "+77011234567",
  address: "Алматы, ул. Абая, 1",
  city: "Алматы",
  timezone: "Asia/Almaty",
  is_active: true,
  telegram_linked: true,
  created_at: "2026-10-05T10:00:00Z",
  company_id: null,
  company_name: null,
  ...over,
});

const SOLO = org({});
const NORTH = org({ id: "o2", name: "Denso Север", slug: "denso-north", company_id: "c1", company_name: "Denso Service" });
const COMPANY: SuperadminCompany = {
  id: "c1",
  name: "Denso Service",
  slug: "denso",
  booking_url: "https://autoslot.kz/b/denso",
  branches_count: 1,
  created_at: "2026-10-06T10:00:00Z",
};

const DETAIL: SuperadminCompanyDetail = {
  ...COMPANY,
  branches: [NORTH],
  users: [
    {
      id: "u1",
      full_name: "Мастер Руслан",
      phone: "+77025556677",
      role: "MASTER",
      is_active: true,
      company_id: "c1",
      organization_id: "o2",
      organization_name: "Denso Север",
      created_at: "2026-10-07T10:00:00Z",
    },
  ],
  invites: [
    {
      id: "i1",
      role: "OWNER",
      company_id: "c1",
      organization_id: null,
      organization_name: null,
      phone: null,
      full_name: null,
      expires_at: "2030-01-01T10:00:00Z",
      created_at: "2026-10-08T10:00:00Z",
    },
  ],
};

const base = (companies: SuperadminCompany[] = [COMPANY], orgs = [SOLO, NORTH]): Handler[] => [
  (c) => (c.method === "GET" && c.path === "/organizations" ? json(200, orgs) : undefined),
  (c) => (c.method === "GET" && c.path === "/companies" ? json(200, companies) : undefined),
];

function setup() {
  const u = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/superadmin"]}>
      <Routes>
        <Route path="/superadmin/login" element={<p>LOGIN</p>} />
        <Route path="/superadmin" element={<SuperadminPage />} />
      </Routes>
    </MemoryRouter>,
  );
  return u;
}

const openCompaniesTab = async (u: ReturnType<typeof userEvent.setup>) =>
  u.click(await screen.findByRole("tab", { name: /Сети/ }));

beforeEach(() => vi.unstubAllGlobals());
afterEach(cleanup);

describe("вкладка «Сети»", () => {
  it("список сетей: название, витрина, число филиалов; в таблице СТО видно, к какой сети относится филиал", async () => {
    mockApi(...base());
    const u = setup();

    expect(await screen.findByText("Сеть: Denso Service")).toBeInTheDocument();
    await openCompaniesTab(u);

    expect(await screen.findByText("Denso Service")).toBeInTheDocument();
    expect(screen.getByText("/b/denso")).toBeInTheDocument();
    expect(screen.getByText(/филиалов: 1/)).toBeInTheDocument();
  });

  it("без сетей — подсказка, как начать", async () => {
    mockApi(...base([]));
    const u = setup();
    await openCompaniesTab(u);
    expect(await screen.findByText(/Сетей пока нет/)).toBeInTheDocument();
  });

  it("создаёт сеть: slug необязателен, после сохранения открывается карточка сети", async () => {
    const created: SuperadminCompany = { ...COMPANY, id: "c2", name: "Без витрины", slug: null, booking_url: null, branches_count: 0 };
    const calls = mockApi(
      (c) => (c.method === "POST" && c.path === "/companies" ? json(201, created) : undefined),
      (c) =>
        c.method === "GET" && c.path === "/companies/c2" ? json(200, { ...created, branches: [], users: [], invites: [] }) : undefined,
      ...base([]),
    );
    const u = setup();
    await openCompaniesTab(u);
    await u.click(await screen.findByRole("button", { name: "Новая сеть" }));
    const dialog = await screen.findByRole("dialog", { name: "Новая сеть" });

    await u.type(within(dialog).getByLabelText("Название сети"), "Без витрины");
    await u.click(within(dialog).getByRole("button", { name: "Создать сеть" }));

    expect(await screen.findByRole("dialog", { name: "Сеть: Без витрины" })).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ name: "Без витрины" });
  });

  it("slug сети: занят — подсказка у поля, зарезервирован — сообщение сервера, плохой формат — не уходит в API", async () => {
    let answer: Response = json(409, { detail: "занят", code: "slug_already_exists" });
    const calls = mockApi((c) => (c.method === "POST" && c.path === "/companies" ? answer : undefined), ...base([]));
    const u = setup();
    await openCompaniesTab(u);
    await u.click(await screen.findByRole("button", { name: "Новая сеть" }));
    const dialog = await screen.findByRole("dialog", { name: "Новая сеть" });
    await u.type(within(dialog).getByLabelText("Название сети"), "Denso");
    await u.type(within(dialog).getByLabelText(/Адрес витрины/), "nomad-auto");
    await u.click(within(dialog).getByRole("button", { name: "Создать сеть" }));
    expect(await within(dialog).findByText(/уже занят СТО или другой сетью/)).toBeInTheDocument();

    answer = json(422, { detail: "Адрес «login» зарезервирован", code: "reserved_slug" });
    await u.clear(within(dialog).getByLabelText(/Адрес витрины/));
    await u.type(within(dialog).getByLabelText(/Адрес витрины/), "assets");
    await u.click(within(dialog).getByRole("button", { name: "Создать сеть" }));
    expect(await within(dialog).findByText(/зарезервирован для служебных страниц/)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1); // зарезервированное отсеяно на клиенте

    await u.clear(within(dialog).getByLabelText(/Адрес витрины/));
    await u.type(within(dialog).getByLabelText(/Адрес витрины/), "ab");
    await u.click(within(dialog).getByRole("button", { name: "Создать сеть" }));
    expect(await within(dialog).findByText(/Только латиница a-z/)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("правка сети отправляет только изменённое, пустой slug убирает витрину", async () => {
    const calls = mockApi(
      (c) => (c.method === "PATCH" && c.path === "/companies/c1" ? json(200, { ...COMPANY, slug: null, booking_url: null }) : undefined),
      ...base(),
    );
    const u = setup();
    await openCompaniesTab(u);
    await u.click(await screen.findByRole("button", { name: "Редактировать сеть: Denso Service" }));
    const dialog = await screen.findByRole("dialog");

    await u.clear(within(dialog).getByLabelText(/Адрес витрины/));
    await u.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ slug: null }));
  });

  it("карточка сети: филиалы, сотрудники, приглашения; можно отключить сотрудника и отозвать приглашение", async () => {
    const calls = mockApi(
      (c) => (c.method === "GET" && c.path === "/companies/c1" ? json(200, DETAIL) : undefined),
      (c) => (c.method === "PATCH" && c.path === "/users/u1" ? json(200, { ...DETAIL.users[0], is_active: false }) : undefined),
      (c) => (c.method === "DELETE" && c.path === "/invites/i1" ? new Response(null, { status: 204 }) : undefined),
      ...base(),
    );
    const u = setup();
    await openCompaniesTab(u);
    await u.click(await screen.findByRole("button", { name: "Открыть сеть: Denso Service" }));

    const dialog = await screen.findByRole("dialog", { name: "Сеть: Denso Service" });
    expect(await within(dialog).findByText("https://autoslot.kz/b/denso")).toBeInTheDocument();
    expect(within(dialog).getByText("/b/denso-north")).toBeInTheDocument();
    expect(within(dialog).getByText(/Мастер Руслан/)).toBeInTheDocument();

    await u.click(within(dialog).getByRole("button", { name: "Отключить: Мастер Руслан" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH" && c.path === "/users/u1")?.body).toEqual({ is_active: false }));

    await u.click(within(dialog).getByRole("button", { name: "Отозвать" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.path === "/invites/i1")).toBe(true));
  });

  it("привязывает одиночное СТО к сети и выводит филиал из сети", async () => {
    const calls = mockApi(
      (c) => (c.method === "GET" && c.path === "/companies/c1" ? json(200, DETAIL) : undefined),
      (c) => (c.method === "PATCH" && c.path.startsWith("/organizations/") ? json(200, { ...SOLO, booking_url: "x" }) : undefined),
      ...base(),
    );
    const u = setup();
    await openCompaniesTab(u);
    await u.click(await screen.findByRole("button", { name: "Открыть сеть: Denso Service" }));
    const dialog = await screen.findByRole("dialog", { name: "Сеть: Denso Service" });

    await u.selectOptions(await within(dialog).findByLabelText("Одиночное СТО для привязки"), "o1");
    await u.click(within(dialog).getByRole("button", { name: "Привязать" }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH" && c.path === "/organizations/o1")?.body).toEqual({ company_id: "c1" }),
    );

    await u.click(within(dialog).getByRole("button", { name: "Убрать из сети: Denso Север" }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH" && c.path === "/organizations/o2")?.body).toEqual({ company_id: null }),
    );
  });
});

describe("приглашение владельца", () => {
  const INVITE = { id: "i9", invite_url: "https://autoslot.kz/invite/accept?token=OWNER-SECRET", expires_at: "2030-01-01T10:00:00Z" };
  const inviteRoute: Handler = (c) => (c.method === "POST" && c.path === "/invites" ? json(201, INVITE) : undefined);

  it("владелец всей сети: company_id, ссылка показывается с кнопкой «Копировать»", async () => {
    const calls = mockApi(inviteRoute, ...base());
    const u = setup();
    await openCompaniesTab(u);
    await u.click(await screen.findByRole("button", { name: "Пригласить владельца: Denso Service" }));
    const dialog = await screen.findByRole("dialog", { name: "Владелец сети «Denso Service»" });

    await u.click(within(dialog).getByRole("button", { name: "Создать ссылку" }));

    expect(await screen.findByText(INVITE.invite_url)).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ company_id: "c1" });
    expect(screen.getByRole("button", { name: "Копировать ссылку" })).toBeInTheDocument();
  });

  it("владелец одного филиала сети: organization_id выбранного филиала, имя и телефон передаются", async () => {
    const calls = mockApi(inviteRoute, ...base());
    const u = setup();
    await openCompaniesTab(u);
    await u.click(await screen.findByRole("button", { name: "Пригласить владельца: Denso Service" }));
    const dialog = await screen.findByRole("dialog");

    await u.selectOptions(within(dialog).getByLabelText("Доступ"), "o2");
    await u.type(within(dialog).getByLabelText(/Имя владельца/), "Нурлан");
    await u.type(within(dialog).getByLabelText(/Телефон владельца/), "7023334455");
    await u.click(within(dialog).getByRole("button", { name: "Создать ссылку" }));

    await screen.findByText(INVITE.invite_url);
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      organization_id: "o2",
      phone: "+77023334455",
      full_name: "Нурлан",
    });
  });

  it("владелец одиночного СТО: кнопка в строке таблицы, приглашение идёт с organization_id", async () => {
    const calls = mockApi(inviteRoute, ...base());
    const u = setup();
    await u.click(await screen.findByRole("button", { name: "Пригласить владельца СТО: Одиночное СТО" }));
    const dialog = await screen.findByRole("dialog", { name: "Владелец СТО «Одиночное СТО»" });
    expect(within(dialog).queryByLabelText("Доступ")).not.toBeInTheDocument(); // выбирать область нечего

    await u.click(within(dialog).getByRole("button", { name: "Создать ссылку" }));

    await screen.findByText(INVITE.invite_url);
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ organization_id: "o1" });
  });

  it("номер уже зарегистрирован — сообщение у поля телефона, ссылка не создаётся", async () => {
    mockApi(
      (c) =>
        c.method === "POST" && c.path === "/invites"
          ? json(409, { detail: "Этот номер уже зарегистрирован", code: "phone_already_registered" })
          : undefined,
      ...base(),
    );
    const u = setup();
    await u.click(await screen.findByRole("button", { name: "Пригласить владельца СТО: Одиночное СТО" }));
    const dialog = await screen.findByRole("dialog");
    await u.type(within(dialog).getByLabelText(/Телефон владельца/), "7023334455");
    await u.click(within(dialog).getByRole("button", { name: "Создать ссылку" }));

    expect(await within(dialog).findByText("Этот номер уже зарегистрирован")).toBeInTheDocument();
    expect(screen.queryByText(/invite\/accept/)).not.toBeInTheDocument();
  });
});

describe("сеть в окнах СТО", () => {
  it("создание СТО: поле «Сеть» выбирается и уходит как company_id", async () => {
    const created = {
      id: "o9", name: "Новый", slug: "novyj", booking_url: "https://x/b/novyj", bind_token: "t", bind_url: null, bind_group_url: null,
    };
    const calls = mockApi((c) => (c.method === "POST" && c.path === "/organizations" ? json(201, created) : undefined), ...base());
    const u = setup();
    await u.click(await screen.findByRole("button", { name: "Новое СТО" }));
    const dialog = await screen.findByRole("dialog", { name: "Новое СТО" });

    await u.type(within(dialog).getByLabelText("Название СТО"), "Новый");
    await u.type(within(dialog).getByLabelText("Телефон"), "7011234567");
    await u.type(within(dialog).getByLabelText("Адрес"), "Алматы, Абая 1");
    await u.type(within(dialog).getByLabelText("Город"), "Алматы");
    await u.selectOptions(within(dialog).getByLabelText(/^Сеть/), "c1");
    await u.click(within(dialog).getByRole("button", { name: "Создать СТО" }));

    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ slug: "novyy", company_id: "c1" }));
  });

  it("без сетей поле «Сеть» в окне создания не показывается", async () => {
    mockApi(...base([]));
    const u = setup();
    await u.click(await screen.findByRole("button", { name: "Новое СТО" }));
    const dialog = await screen.findByRole("dialog", { name: "Новое СТО" });
    expect(within(dialog).queryByLabelText(/^Сеть/)).not.toBeInTheDocument();
  });

  it("правка СТО: смена сети уходит как company_id, «без сети» — null", async () => {
    const calls = mockApi(
      (c) => (c.method === "PATCH" && c.path.startsWith("/organizations/") ? json(200, { ...NORTH, company_id: null, company_name: null, booking_url: "x" }) : undefined),
      ...base(),
    );
    const u = setup();
    await u.click(await screen.findByRole("button", { name: "Редактировать: Denso Север" }));
    const dialog = await screen.findByRole("dialog");

    await u.selectOptions(within(dialog).getByLabelText(/^Сеть/), "");
    await u.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ company_id: null }));
  });

  it("правка СТО без изменения сети не присылает company_id", async () => {
    const calls = mockApi(
      (c) => (c.method === "PATCH" ? json(200, { ...NORTH, name: "Denso Север 2", booking_url: "x" }) : undefined),
      ...base(),
    );
    const u = setup();
    await u.click(await screen.findByRole("button", { name: "Редактировать: Denso Север" }));
    const dialog = await screen.findByRole("dialog");
    await u.type(within(dialog).getByLabelText("Название СТО"), " 2");
    await u.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ name: "Denso Север 2" }));
  });
});
