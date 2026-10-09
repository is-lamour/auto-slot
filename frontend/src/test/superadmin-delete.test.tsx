import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Modal } from "@/components/admin/Modal";
import { CopyButton } from "@/components/superadmin/shared";
import { Button } from "@/components/ui/Button";
import { ToastProvider, useToast } from "@/components/ui/Toast";
import { ApiError } from "@/api/client";
import { describeError } from "@/lib/errors";
import SuperadminPage from "@/pages/SuperadminPage";
import type { SuperadminCompany, SuperadminOrgDeletionImpact, SuperadminOrgListItem } from "@/types";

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
  name: "Нур Авто",
  slug: "nur-avto",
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

const NUR = org({});
const OTHER = org({ id: "o2", name: "Бишкек Моторс", slug: "bishkek-motors" });
const IMPACT: SuperadminOrgDeletionImpact = { bookings_total: 124, bookings_upcoming_active: 3, staff: 2, invites: 1 };

const company = (over: Partial<SuperadminCompany>): SuperadminCompany => ({
  id: "c1",
  name: "Denso Service",
  slug: "denso",
  booking_url: "https://autoslot.kz/b/denso",
  branches_count: 0,
  created_at: "2026-10-06T10:00:00Z",
  owner: { state: "none" },
  ...over,
});

const lists = (orgs: SuperadminOrgListItem[], companies: SuperadminCompany[] = []): Handler[] => {
  let currentOrgs = orgs;
  let currentCompanies = companies;
  return [
    // после успешного DELETE сервер уже не отдаёт удалённую строку
    (c) => {
      if (c.method === "DELETE" && c.path.startsWith("/organizations/")) currentOrgs = currentOrgs.filter((o) => !c.path.endsWith(o.id));
      if (c.method === "DELETE" && c.path.startsWith("/companies/")) currentCompanies = currentCompanies.filter((x) => !c.path.endsWith(x.id));
      return undefined;
    },
    (c) => (c.method === "GET" && c.path === "/organizations" ? json(200, currentOrgs) : undefined),
    (c) => (c.method === "GET" && c.path === "/companies" ? json(200, currentCompanies) : undefined),
  ];
};

const impactRoute =
  (impact: SuperadminOrgDeletionImpact = IMPACT): Handler =>
  (c) =>
    c.method === "GET" && c.path.endsWith("/deletion-impact") ? json(200, impact) : undefined;

function setup() {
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
  return u;
}

type User = ReturnType<typeof userEvent.setup>;

async function openDeleteOrg(u: User, name = "Нур Авто") {
  await u.click(await screen.findByRole("button", { name: `Редактировать: ${name}` }));
  const edit = await screen.findByRole("dialog", { name: `Редактировать: ${name}` });
  await u.click(within(edit).getByRole("button", { name: "Удалить СТО…" }));
  return screen.findByRole("dialog", { name: `Удалить СТО «${name}»?` });
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(cleanup);

describe("удаление СТО", () => {
  it("опасная зона в окне правки открывает подтверждение с последствиями", async () => {
    mockApi(impactRoute(), ...lists([NUR, OTHER]));
    const u = setup();
    const dialog = await openDeleteOrg(u);

    expect(within(dialog).getByText(/необратимо/)).toBeInTheDocument();
    expect(await within(dialog).findByText("124")).toBeInTheDocument(); // записей
    expect(within(dialog).getByText(/Сотрудников/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Неиспользованных приглашений/)).toBeInTheDocument();
    // окно правки заменено окном удаления
    expect(screen.queryByRole("dialog", { name: "Редактировать: Нур Авто" })).not.toBeInTheDocument();
  });

  it("кнопка заблокирована, пока не введено название; регистр и пробелы не важны", async () => {
    const calls = mockApi(impactRoute(), ...lists([NUR, OTHER]));
    const u = setup();
    const dialog = await openDeleteOrg(u);
    const del = within(dialog).getByRole("button", { name: "Удалить СТО" });
    const input = within(dialog).getByLabelText(/Введите название «Нур Авто»/);

    expect(del).toBeDisabled();
    await u.type(input, "Нур");
    expect(del).toBeDisabled();
    await u.clear(input);
    await u.type(input, "  нур   АВТО ");
    expect(del).toBeEnabled();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("предупреждение о предстоящих записях со склонением", async () => {
    for (const [n, text] of [
      [1, "1 предстоящая запись"],
      [3, "3 предстоящие записи"],
      [5, "5 предстоящих записей"],
      [21, "21 предстоящая запись"],
    ] as const) {
      cleanup();
      vi.unstubAllGlobals();
      mockApi(impactRoute({ ...IMPACT, bookings_upcoming_active: n }), ...lists([NUR]));
      const u = setup();
      const dialog = await openDeleteOrg(u);
      const alert = await within(dialog).findByRole("alert");
      expect(alert).toHaveTextContent(text);
      expect(alert).toHaveTextContent("клиенты не получат уведомление");
    }
  });

  it("без предстоящих записей красного предупреждения нет", async () => {
    mockApi(impactRoute({ ...IMPACT, bookings_upcoming_active: 0 }), ...lists([NUR]));
    const u = setup();
    const dialog = await openDeleteOrg(u);
    await within(dialog).findByText("124");
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("удаляет: DELETE по id, строка пропадает, тост, окно закрыто", async () => {
    const calls = mockApi(...lists([NUR, OTHER]), impactRoute(), (c) =>
      c.method === "DELETE" && c.path === "/organizations/o1" ? new Response(null, { status: 204 }) : undefined,
    );
    const u = setup();
    const dialog = await openDeleteOrg(u);
    await u.type(within(dialog).getByLabelText(/Введите название/), "Нур Авто");
    await u.click(within(dialog).getByRole("button", { name: "Удалить СТО" }));

    expect(await screen.findByText("СТО «Нур Авто» удалено")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.path)).toEqual(["/organizations/o1"]);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Редактировать: Нур Авто" })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Редактировать: Бишкек Моторс" })).toBeInTheDocument();
  });

  it("во время удаления идёт индикатор, окно не закрывается по Escape", async () => {
    let finish: (r: Response) => void = () => {};
    mockApi(
      impactRoute(),
      (c) =>
        c.method === "DELETE"
          ? (new Promise<Response>((resolve) => (finish = resolve)) as unknown as Response)
          : undefined,
      ...lists([NUR]),
    );
    const u = setup();
    const dialog = await openDeleteOrg(u);
    await u.type(within(dialog).getByLabelText(/Введите название/), "Нур Авто");
    await u.click(within(dialog).getByRole("button", { name: "Удалить СТО" }));

    const busy = await within(dialog).findByRole("button", { name: "Удаляем…" });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(within(dialog).getByRole("button", { name: "Отмена" })).toBeDisabled();
    await u.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: /Удалить СТО/ })).toBeInTheDocument();

    await act(async () => finish(new Response(null, { status: 204 })));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("ошибка сервера остаётся в окне, кнопка снова доступна", async () => {
    mockApi(
      impactRoute({ ...IMPACT, bookings_upcoming_active: 0 }),
      (c) => (c.method === "DELETE" ? json(500, { detail: "Internal Server Error" }) : undefined),
      ...lists([NUR]),
    );
    const u = setup();
    const dialog = await openDeleteOrg(u);
    await u.type(within(dialog).getByLabelText(/Введите название/), "Нур Авто");
    await u.click(within(dialog).getByRole("button", { name: "Удалить СТО" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Сервер временно недоступен. Повторите через минуту");
    expect(within(dialog).getByRole("button", { name: "Удалить СТО" })).toBeEnabled();
    expect(screen.queryByText(/удалено/)).not.toBeInTheDocument();
  });

  it("СТО уже удалено (404): понятное сообщение сервера", async () => {
    mockApi(impactRoute({ ...IMPACT, bookings_upcoming_active: 0 }), (c) => (c.method === "DELETE" ? json(404, { detail: "СТО не найдено" }) : undefined), ...lists([NUR]));
    const u = setup();
    const dialog = await openDeleteOrg(u);
    await u.type(within(dialog).getByLabelText(/Введите название/), "Нур Авто");
    await u.click(within(dialog).getByRole("button", { name: "Удалить СТО" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("СТО не найдено");
  });

  it("не удалось посчитать последствия: предупреждение, удалить всё равно можно", async () => {
    const calls = mockApi(
      (c) => (c.path.endsWith("/deletion-impact") ? json(500, { detail: "boom" }) : undefined),
      (c) => (c.method === "DELETE" ? new Response(null, { status: 204 }) : undefined),
      ...lists([NUR]),
    );
    const u = setup();
    const dialog = await openDeleteOrg(u);
    expect(await within(dialog).findByText(/Не удалось посчитать/)).toBeInTheDocument();
    await u.type(within(dialog).getByLabelText(/Введите название/), "Нур Авто");
    await u.click(within(dialog).getByRole("button", { name: "Удалить СТО" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
  });

  it("«Отмена» закрывает окно без запроса на удаление", async () => {
    const calls = mockApi(impactRoute(), ...lists([NUR]));
    const u = setup();
    const dialog = await openDeleteOrg(u);
    await u.click(within(dialog).getByRole("button", { name: "Отмена" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("401 при удалении уводит на страницу входа", async () => {
    mockApi(impactRoute(), (c) => (c.method === "DELETE" ? json(401, { detail: "Требуется вход" }) : undefined), ...lists([NUR]));
    const u = setup();
    const dialog = await openDeleteOrg(u);
    await u.type(within(dialog).getByLabelText(/Введите название/), "Нур Авто");
    await u.click(within(dialog).getByRole("button", { name: "Удалить СТО" }));
    expect(await screen.findByText("LOGIN")).toBeInTheDocument();
  });
});

describe("удаление сети", () => {
  const openCompanies = async (u: User) => u.click(await screen.findByRole("tab", { name: /Сети/ }));

  it("с филиалами кнопка заблокирована и объясняет почему", async () => {
    mockApi(...lists([NUR], [company({ branches_count: 2 })]));
    const u = setup();
    await openCompanies(u);
    await u.click(await screen.findByRole("button", { name: "Редактировать сеть: Denso Service" }));
    const dialog = await screen.findByRole("dialog", { name: /Редактировать сеть/ });

    expect(within(dialog).getByText(/Сначала отвяжите или удалите филиалы этой сети \(сейчас: 2\)/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Удалить сеть…" })).toBeDisabled();
  });

  it("без филиалов: подтверждение по названию, DELETE, тост, сеть пропадает", async () => {
    const calls = mockApi(
      ...lists([NUR], [company({ owner: { state: "active", user_id: "u1", name: "Айбек", phone: "+77011112233" } })]),
      (c) => (c.method === "DELETE" && c.path === "/companies/c1" ? new Response(null, { status: 204 }) : undefined),
    );
    const u = setup();
    await openCompanies(u);
    await u.click(await screen.findByRole("button", { name: "Редактировать сеть: Denso Service" }));
    await u.click(within(await screen.findByRole("dialog", { name: /Редактировать сеть/ })).getByRole("button", { name: "Удалить сеть…" }));

    const dialog = await screen.findByRole("dialog", { name: "Удалить сеть «Denso Service»?" });
    expect(within(dialog).getByText(/аккаунт владельца \(Айбек\)/)).toBeInTheDocument();
    expect(within(dialog).getByText(/\/b\/denso/)).toBeInTheDocument();
    const del = within(dialog).getByRole("button", { name: "Удалить сеть" });
    expect(del).toBeDisabled();
    await u.type(within(dialog).getByLabelText(/Введите название/), "denso service");
    await u.click(del);

    expect(await screen.findByText("Сеть «Denso Service» удалена")).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.path)).toEqual(["/companies/c1"]);
    await waitFor(() => expect(screen.getByText(/Сетей пока нет/)).toBeInTheDocument());
  });

  it("сервер ответил 409: сообщение «Сначала отвяжите…» показано в окне", async () => {
    mockApi(
      (c) =>
        c.method === "DELETE"
          ? json(409, { detail: "Сначала отвяжите или удалите филиалы этой сети", code: "company_has_branches" })
          : undefined,
      ...lists([NUR], [company({})]),
    );
    const u = setup();
    await openCompanies(u);
    await u.click(await screen.findByRole("button", { name: "Редактировать сеть: Denso Service" }));
    await u.click(within(await screen.findByRole("dialog", { name: /Редактировать сеть/ })).getByRole("button", { name: "Удалить сеть…" }));
    const dialog = await screen.findByRole("dialog", { name: /Удалить сеть/ });
    await u.type(within(dialog).getByLabelText(/Введите название/), "Denso Service");
    await u.click(within(dialog).getByRole("button", { name: "Удалить сеть" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Сначала отвяжите или удалите филиалы этой сети");
    expect(screen.queryByText(/Сеть «Denso Service» удалена/)).not.toBeInTheDocument();
  });

  it("опасная зона есть и в карточке сети", async () => {
    mockApi(
      (c) =>
        c.method === "GET" && c.path === "/companies/c1"
          ? json(200, { ...company({}), branches: [], users: [], invites: [] })
          : undefined,
      ...lists([NUR], [company({})]),
    );
    const u = setup();
    await openCompanies(u);
    await u.click(await screen.findByRole("button", { name: "Открыть сеть: Denso Service" }));
    const detail = await screen.findByRole("dialog", { name: "Сеть: Denso Service" });
    await u.click(await within(detail).findByRole("button", { name: "Удалить сеть…" }));
    expect(await screen.findByRole("dialog", { name: "Удалить сеть «Denso Service»?" })).toBeInTheDocument();
  });
});

describe("тосты", () => {
  function Demo() {
    const toast = useToast();
    return (
      <>
        <button onClick={() => toast.success("Готово")}>ok</button>
        <button onClick={() => toast.error("Сбой")}>bad</button>
        <button onClick={() => toast.info("Подсказка")}>info</button>
      </>
    );
  }

  it("появляется в зоне aria-live, закрывается кнопкой и сам через 4 секунды", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(
        <ToastProvider>
          <Demo />
        </ToastProvider>,
      );
      const u = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await u.click(screen.getByText("ok"));
      const toast = screen.getByText("Готово");
      expect(toast.closest("[aria-live=polite]")).not.toBeNull();
      expect(screen.getByRole("status")).toHaveTextContent("Готово");

      await u.click(screen.getByRole("button", { name: "Закрыть уведомление" }));
      expect(screen.queryByText("Готово")).not.toBeInTheDocument();

      await u.click(screen.getByText("ok"));
      expect(screen.getByText("Готово")).toBeInTheDocument();
      act(() => void vi.advanceTimersByTime(4100));
      expect(screen.queryByText("Готово")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("ошибка — role=alert и живёт дольше успеха", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(
        <ToastProvider>
          <Demo />
        </ToastProvider>,
      );
      const u = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await u.click(screen.getByText("bad"));
      expect(screen.getByRole("alert")).toHaveTextContent("Сбой");
      act(() => void vi.advanceTimersByTime(5000));
      expect(screen.getByText("Сбой")).toBeInTheDocument();
      act(() => void vi.advanceTimersByTime(2500));
      expect(screen.queryByText("Сбой")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("показывает не больше четырёх одновременно", async () => {
    render(
      <ToastProvider>
        <Demo />
      </ToastProvider>,
    );
    const u = userEvent.setup();
    for (let i = 0; i < 6; i++) await u.click(screen.getByText("info"));
    expect(screen.getAllByText("Подсказка")).toHaveLength(4);
  });

  it("без провайдера useToast не падает", async () => {
    render(<Demo />);
    const u = userEvent.setup();
    await u.click(screen.getByText("ok"));
    expect(screen.queryByText("Готово")).not.toBeInTheDocument();
  });

  it("копирование ссылки: тост «Ссылка скопирована»", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(async () => {}) }, configurable: true });
    render(
      <ToastProvider>
        <CopyButton text="https://x" copiedMessage="Ссылка скопирована" />
      </ToastProvider>,
    );
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Копировать" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Ссылка скопирована");
  });

  it("правка СТО: тост «СТО «…» сохранено»", async () => {
    mockApi(
      (c) =>
        c.method === "PATCH" && c.path === "/organizations/o1"
          ? json(200, { ...NUR, name: "Нур Авто Плюс", booking_url: "https://autoslot.kz/b/nur-avto" })
          : undefined,
      ...lists([NUR]),
    );
    const u = setup();
    await u.click(await screen.findByRole("button", { name: "Редактировать: Нур Авто" }));
    const dialog = await screen.findByRole("dialog", { name: /Редактировать/ });
    const name = within(dialog).getByLabelText("Название СТО");
    await u.clear(name);
    await u.type(name, "Нур Авто Плюс");
    await u.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText("СТО «Нур Авто Плюс» сохранено")).toBeInTheDocument();
  });
});

describe("describeError", () => {
  const err = (status: number, message: string, retryAfter?: number) => new ApiError(status, "x", message, {}, retryAfter);

  it("переводит технические коды в понятный текст", () => {
    expect(describeError(err(401, "Требуется вход"))).toBe("Сессия закончилась. Войдите заново");
    expect(describeError(err(404, "Not Found"))).toMatch(/Вход суперадмина выключен/);
    expect(describeError(err(429, "x", 12))).toBe("Слишком много попыток. Повторите через 12 с");
    expect(describeError(err(429, "x"))).toBe("Слишком много попыток. Повторите через 60 с");
    expect(describeError(err(500, "Internal Server Error"))).toBe("Сервер временно недоступен. Повторите через минуту");
    expect(describeError(err(502, "Bad Gateway"))).toBe("Сервер временно недоступен. Повторите через минуту");
    expect(describeError(err(500, "Что-то пошло не так. Повторите попытку"))).toBe("Сервер временно недоступен. Повторите через минуту");
    expect(describeError(new Error("boom"))).toBe("Что-то пошло не так. Повторите попытку");
  });

  it("свои сообщения сервера не затирает", () => {
    expect(describeError(err(409, "Сначала отвяжите или удалите филиалы этой сети"))).toBe(
      "Сначала отвяжите или удалите филиалы этой сети",
    );
    expect(describeError(err(404, "СТО не найдено"))).toBe("СТО не найдено");
    expect(describeError(err(0, "Нет связи с сервером. Проверьте интернет и повторите"))).toMatch(/Нет связи/);
    expect(describeError(err(500, "Сервер недоступен"))).toBe("Сервер недоступен");
  });
});

describe("кнопка и окно", () => {
  it("loading блокирует кнопку и помечает её занятой", () => {
    render(<Button loading>Сохранить</Button>);
    const btn = screen.getByRole("button", { name: "Сохранить" });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("aria-busy", "true");
    expect(btn.querySelector("svg.animate-spin")).not.toBeNull();
  });

  it("обычная кнопка без индикатора", () => {
    render(<Button>Сохранить</Button>);
    const btn = screen.getByRole("button", { name: "Сохранить" });
    expect(btn).toBeEnabled();
    expect(btn).not.toHaveAttribute("aria-busy");
    expect(btn.querySelector("svg")).toBeNull();
  });

  it("danger-вариант — красная кнопка", () => {
    render(<Button variant="danger">Удалить</Button>);
    expect(screen.getByRole("button", { name: "Удалить" }).className).toContain("bg-danger");
  });

  it("окно подгоняется под видимую область, когда выезжает клавиатура", () => {
    const listeners: Record<string, () => void> = {};
    const vv = {
      height: 380,
      offsetTop: 12,
      addEventListener: (name: string, fn: () => void) => (listeners[name] = fn),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal("visualViewport", vv);
    Object.defineProperty(window, "visualViewport", { value: vv, configurable: true });
    try {
      render(
        <Modal title="Окно" onClose={() => {}} footer={<button>Сохранить</button>}>
          <input aria-label="Поле" />
        </Modal>,
      );
      const overlay = screen.getByRole("dialog").parentElement!;
      expect(overlay).toHaveStyle({ height: "380px", top: "12px" });
      act(() => {
        vv.height = 300;
        listeners.resize();
      });
      expect(overlay).toHaveStyle({ height: "300px" });
      // футер с кнопками вне прокручиваемой области
      expect(screen.getByRole("button", { name: "Сохранить" }).closest(".overflow-y-auto")).toBeNull();
    } finally {
      Object.defineProperty(window, "visualViewport", { value: undefined, configurable: true });
    }
  });

  it("поле в фокусе прокручивается в видимую часть", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(
        <Modal title="Окно" onClose={() => {}}>
          <input aria-label="Поле" />
        </Modal>,
      );
      const field = screen.getByLabelText("Поле");
      const scroll = vi.fn();
      field.scrollIntoView = scroll;
      field.focus();
      act(() => void vi.advanceTimersByTime(400));
      expect(scroll).toHaveBeenCalledWith({ block: "center", behavior: "smooth" });
    } finally {
      vi.useRealTimers();
    }
  });
});
