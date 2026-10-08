import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setToken } from "@/lib/adminSession";
import { fileToDataUrl, ImageError } from "@/lib/image";
import { toDay, toDraft, validateDay } from "@/lib/schedule";
import AdminLayout from "@/pages/admin/AdminLayout";
import BaysPage from "@/pages/admin/BaysPage";
import SchedulePage from "@/pages/admin/SchedulePage";
import ServicesPage from "@/pages/admin/ServicesPage";
import SettingsPage from "@/pages/admin/SettingsPage";
import type { AdminBay, AdminOrganizationFull, AdminSchedule, AdminService, DaySchedule } from "@/types";

// Реальный resize требует canvas, которого нет в jsdom: подменяем только его (проверки типа/размера покрыты в branding.test)
vi.mock("@/lib/image", async (original) => ({
  ...(await original<typeof import("@/lib/image")>()),
  fileToDataUrl: vi.fn(),
}));

const PNG_URL = "data:image/png;base64,iVBORw0KGgo=";
const JPEG_URL = "data:image/jpeg;base64,/9j/4AAQ";

const json = (status: number, body?: unknown) =>
  body === undefined
    ? new Response(null, { status })
    : new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

type Handler = (body: any, url: URL) => Response | Promise<Response>;

/** Ключ маршрута: "METHOD /path"; сегменты-идентификаторы в пути заменяются на :id. */
function mockApi(routes: Record<string, Handler>) {
  const calls: { method: string; path: string; body?: any }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      const path = url.pathname.replace("/api/v1", "").replace(/^(\/admin\/[a-z/-]+?)\/[^/]+$/, (m, base) =>
        /^\/admin\/(services|work-bays|schedule\/exceptions)$/.test(base) ? `${base}/:id` : m,
      );
      calls.push({ method, path, body });
      const handler = routes[`${method} ${path}`];
      return handler ? handler(body, url) : json(404, { detail: `no mock for ${method} ${path}` });
    }),
  );
  return calls;
}

const ORG = { id: "o1", name: "Nomad Auto", slug: "nomad-auto", timezone: "Asia/Almaty", currency: "KZT" as const };
const FULL: AdminOrganizationFull = {
  ...ORG,
  phone: "+77011234567",
  address: "Абая 1",
  city: "Алматы",
  extra_phone: null,
  whatsapp: null,
  instagram: null,
  website: null,
  auto_confirm: false,
  slot_step_minutes: 30,
  min_lead_minutes: 60,
  pending_timeout_minutes: 30,
  pending_timeout_action: "reject",
  theme: { brand: null, radius: null, logo_url: null, banner_url: null },
};

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin" element={<AdminLayout />}>
          <Route path="services" element={<ServicesPage />} />
          <Route path="bays" element={<BaysPage />} />
          <Route path="schedule" element={<SchedulePage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(fileToDataUrl).mockReset();
  setToken("jwt");
});

describe("навигация админки", () => {
  it("показывает все разделы и подсвечивает текущий", async () => {
    mockApi({ "GET /admin/auth/me": () => json(200, ORG), "GET /admin/services": () => json(200, []) });
    renderAt("/admin/services");
    const nav = await screen.findByRole("navigation", { name: "Разделы" });
    for (const name of ["Записи", "Услуги", "Посты", "График", "Настройки"]) {
      expect(within(nav).getByRole("link", { name })).toBeInTheDocument();
    }
    expect(within(nav).getByRole("link", { name: "Услуги" })).toHaveAttribute("aria-current", "page");
  });
});

describe("услуги", () => {
  const S: AdminService[] = [
    { id: "s1", name: "Замена масла", description: "С фильтром", price: 12000, duration_minutes: 30, is_active: true },
    { id: "s2", name: "Старая услуга", description: null, price: 500, duration_minutes: 15, is_active: false },
  ];

  it("разделяет активные и архивные", async () => {
    mockApi({ "GET /admin/auth/me": () => json(200, ORG), "GET /admin/services": () => json(200, S) });
    renderAt("/admin/services");
    expect(await screen.findByText("Замена масла")).toBeInTheDocument();
    const archive = screen.getByRole("region", { name: "Архив" });
    expect(within(archive).getByText("Старая услуга")).toBeInTheDocument();
    expect(within(archive).getByRole("button", { name: "Вернуть" })).toBeInTheDocument();
  });

  it("создаёт услугу и валидирует поля до запроса", async () => {
    const user = userEvent.setup();
    const created = { id: "s3", name: "Диагностика", description: null, price: 5000, duration_minutes: 45, is_active: true };
    const calls = mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/services": () => json(200, []),
      "POST /admin/services": () => json(201, created),
    });
    renderAt("/admin/services");
    await user.click(await screen.findByRole("button", { name: /Услуга/ }));
    const dialog = screen.getByRole("dialog");

    await user.clear(within(dialog).getByLabelText("Длительность, мин"));
    await user.type(within(dialog).getByLabelText("Длительность, мин"), "3");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    expect(within(dialog).getByText("Название — минимум 2 символа")).toBeInTheDocument();
    expect(within(dialog).getByText("Длительность от 5 до 720 минут")).toBeInTheDocument();
    expect(within(dialog).getByText("Цена от 0 до 100 000 000 ₸")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);

    await user.type(within(dialog).getByLabelText("Название"), "Диагностика");
    await user.clear(within(dialog).getByLabelText("Длительность, мин"));
    await user.type(within(dialog).getByLabelText("Длительность, мин"), "45");
    await user.type(within(dialog).getByLabelText("Цена, ₸"), "5000");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      name: "Диагностика",
      duration_minutes: 45,
      price: 5000,
      description: null,
    });
    expect(screen.getByText("Диагностика")).toBeInTheDocument();
  });

  it("редактирует услугу через PATCH", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/services": () => json(200, S),
      "PATCH /admin/services/:id": (b) => json(200, { ...S[0], ...b }),
    });
    renderAt("/admin/services");
    await user.click(await screen.findByRole("button", { name: "Изменить: Замена масла" }));
    const dialog = screen.getByRole("dialog");
    const price = within(dialog).getByLabelText("Цена, ₸");
    await user.clear(price);
    await user.type(price, "15000");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ price: 15000, name: "Замена масла" });
    expect(screen.getByText(/15\s000/)).toBeInTheDocument();
  });

  it("архивирует после подтверждения и возвращает из архива", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/services": () => json(200, S),
      "PATCH /admin/services/:id": (b) => json(200, { ...(b.is_active ? S[1] : S[0]), ...b }),
    });
    renderAt("/admin/services");
    const active = await screen.findByText("Замена масла");
    await user.click(within(active.closest("li")!).getByRole("button", { name: "В архив" }));
    expect(calls.some((c) => c.method === "PATCH")).toBe(false); // сначала подтверждение
    await user.click(within(active.closest("li")!).getByRole("button", { name: "Да" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ is_active: false }));
    const archive = await screen.findByRole("region", { name: "Архив" });
    expect(within(archive).getByText("Замена масла")).toBeInTheDocument();

    await user.click(within(archive).getAllByRole("button", { name: "Вернуть" })[0]);
    await waitFor(() => expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(2));
  });
});

describe("посты", () => {
  const B: AdminBay[] = [
    { id: "b2", name: "Пост 2", is_active: true, sort_order: 2 },
    { id: "b1", name: "Пост 1", is_active: true, sort_order: 1 },
  ];

  it("сортирует по sort_order и добавляет пост", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/work-bays": () => json(200, B),
      "POST /admin/work-bays": () => json(201, { id: "b3", name: "Яма", is_active: true, sort_order: 3 }),
    });
    renderAt("/admin/bays");
    await screen.findByText("Пост 1");
    const names = within(screen.getByRole("main")).getAllByRole("listitem").map((li) => li.querySelector("p")?.textContent);
    expect(names).toEqual(["Пост 1", "Пост 2"]);

    await user.click(screen.getByRole("button", { name: /^Пост$/ }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    expect(within(dialog).getByText("Введите название поста")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Название"), "Яма");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ name: "Яма" });
    expect(screen.getByText("Яма")).toBeInTheDocument();
  });

  it("переименовывает пост", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/work-bays": () => json(200, B),
      "PATCH /admin/work-bays/:id": (b) => json(200, { ...B[1], ...b }),
    });
    renderAt("/admin/bays");
    await user.click(await screen.findByRole("button", { name: "Изменить: Пост 1" }));
    const input = within(screen.getByRole("dialog")).getByLabelText("Название");
    await user.clear(input);
    await user.type(input, "Подъёмник A");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText("Подъёмник A")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ name: "Подъёмник A" });
  });

  it("архивация с активными записями (409) показывает понятное сообщение", async () => {
    const user = userEvent.setup();
    mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/work-bays": () => json(200, B),
      "PATCH /admin/work-bays/:id": () => json(409, { detail: "busy", code: "bay_has_active_bookings" }),
    });
    renderAt("/admin/bays");
    const li = (await screen.findByText("Пост 1")).closest("li")!;
    await user.click(within(li).getByRole("button", { name: "В архив" }));
    await user.click(within(li).getByRole("button", { name: "Да" }));
    expect(await within(li).findByRole("alert")).toHaveTextContent("активные будущие записи");
    expect(within(li).queryByText("В архиве")).not.toBeInTheDocument();
  });

  it("перестановка отправляет новые sort_order", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/work-bays": () => json(200, B),
      "PATCH /admin/work-bays/:id": (b) => json(200, { ...B[0], ...b }),
    });
    renderAt("/admin/bays");
    await user.click(await screen.findByRole("button", { name: "Ниже: Пост 1" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(2));
    expect(calls.filter((c) => c.method === "PATCH").map((c) => c.body)).toEqual([{ sort_order: 1 }, { sort_order: 2 }]);
  });
});

describe("график: преобразование окон", () => {
  const day = (windows: DaySchedule["windows"], off = false): DaySchedule => ({ day_of_week: 0, is_day_off: off, windows });

  it("два окна = смена с перерывом и обратно без потерь", () => {
    const d = day([{ start: "09:00", end: "13:00" }, { start: "14:00", end: "18:00" }]);
    const draft = toDraft(d);
    expect(draft).toMatchObject({ start: "09:00", end: "18:00", breaks: [{ start: "13:00", end: "14:00" }] });
    expect(toDay(draft)).toEqual(d);
  });

  it("выходной даёт пустой список окон", () => {
    expect(toDay({ ...toDraft(day([{ start: "09:00", end: "18:00" }])), is_day_off: true }).windows).toEqual([]);
  });

  it("валидация: перерыв вне смены и пересечение перерывов", () => {
    const msg = { order: "order", overlap: "overlap", empty: "empty" };
    const base = toDraft(day([{ start: "09:00", end: "18:00" }]));
    expect(validateDay({ ...base, breaks: [{ start: "08:00", end: "10:00" }] }, msg)?.breaks?.[0]).toBe("order");
    expect(validateDay({ ...base, end: "08:00" }, msg)?.hours).toBe("order");
    expect(
      validateDay({ ...base, breaks: [{ start: "12:00", end: "14:00" }, { start: "13:00", end: "15:00" }] }, msg)?.breaks?.[1],
    ).toBe("overlap");
    expect(validateDay({ ...base, breaks: [{ start: "13:00", end: "14:00" }] }, msg)).toBeNull();
  });
});

describe("график работы", () => {
  const week = (): DaySchedule[] =>
    Array.from({ length: 7 }, (_, i) =>
      i === 6
        ? { day_of_week: i, is_day_off: true, windows: [] }
        : { day_of_week: i, is_day_off: false, windows: [{ start: "09:00", end: "18:00" }] },
    );
  const SCHEDULE: AdminSchedule = {
    timezone: "Asia/Almaty",
    days: week(),
    exceptions: [{ id: "e1", date: "2030-03-21", reason: "Наурыз", is_day_off: true, start_time: null, end_time: null }],
  };

  it("сохраняет неделю: перерыв превращается в два окна, выходной — в пустой список", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/schedule": () => json(200, SCHEDULE),
      "PUT /admin/schedule": (b) => json(200, { ...SCHEDULE, days: b.days }),
    });
    renderAt("/admin/schedule");
    await screen.findByText("Понедельник");

    await user.click(screen.getByRole("button", { name: "Добавить перерыв · Понедельник" }));
    await user.click(screen.getByRole("checkbox", { name: "Выходной: Суббота" }));
    await user.click(screen.getByRole("button", { name: "Сохранить график" }));

    expect(await screen.findByText("Сохранено")).toBeInTheDocument();
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.body.days).toHaveLength(7);
    expect(put.body.days[0]).toEqual({
      day_of_week: 0,
      is_day_off: false,
      windows: [{ start: "09:00", end: "13:00" }, { start: "14:00", end: "18:00" }],
    });
    expect(put.body.days[5]).toEqual({ day_of_week: 5, is_day_off: true, windows: [] });
  });

  it("не отправляет неверный график", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ "GET /admin/auth/me": () => json(200, ORG), "GET /admin/schedule": () => json(200, SCHEDULE) });
    renderAt("/admin/schedule");
    await screen.findByText("Понедельник");
    const end = screen.getByLabelText("До · Понедельник");
    await user.clear(end);
    await user.type(end, "08:00");
    await user.click(screen.getByRole("button", { name: "Сохранить график" }));
    expect(await screen.findAllByText("Конец должен быть позже начала")).not.toHaveLength(0);
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("добавляет и удаляет исключения", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/schedule": () => json(200, SCHEDULE),
      "POST /admin/schedule/exceptions": (b) =>
        json(201, { id: "e2", reason: null, start_time: null, end_time: null, ...b }),
      "DELETE /admin/schedule/exceptions/:id": () => json(204),
    });
    renderAt("/admin/schedule");
    expect(await screen.findByText(/Наурыз/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Добавить" }));
    expect(screen.getByText("Выберите дату")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Дата"), "2030-05-01");
    await user.selectOptions(screen.getByLabelText("Тип"), "shift");
    await user.clear(screen.getByLabelText("С"));
    await user.type(screen.getByLabelText("С"), "10:00");
    await user.clear(screen.getByLabelText("До"));
    await user.type(screen.getByLabelText("До"), "14:00");
    await user.click(screen.getByRole("button", { name: "Добавить" }));

    await waitFor(() => expect(calls.find((c) => c.method === "POST")).toBeTruthy());
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      date: "2030-05-01",
      reason: null,
      is_day_off: false,
      start_time: "10:00",
      end_time: "14:00",
    });
    expect(await screen.findByText(/Особая смена: 10:00–14:00/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Удалить: 2030-03-21" }));
    await waitFor(() => expect(screen.queryByText(/Наурыз/)).not.toBeInTheDocument());
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/admin/schedule/exceptions/:id")).toBe(true);
  });
});

describe("настройки СТО", () => {
  it("сохраняет профиль и оформление одним PATCH", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/organization": () => json(200, FULL),
      "PATCH /admin/organization": (b) => json(200, { ...FULL, ...b }),
    });
    renderAt("/admin/settings");
    const name = await screen.findByLabelText("Название");
    await user.clear(name);
    await user.type(name, "Кочевник Авто");
    await user.type(screen.getByLabelText("Фирменный цвет"), "#2563EB");
    await user.click(screen.getByRole("radio", { name: "Круглые" }));
    vi.mocked(fileToDataUrl).mockResolvedValueOnce(PNG_URL);
    await user.upload(screen.getByLabelText("Логотип"), new File(["x"], "logo.png", { type: "image/png" }));
    expect(await screen.findByAltText("Логотип: предпросмотр")).toHaveAttribute("src", PNG_URL);
    await user.click(screen.getByRole("button", { name: "Сохранить" }));

    expect(await screen.findByText("Сохранено")).toBeInTheDocument();
    expect(vi.mocked(fileToDataUrl)).toHaveBeenCalledWith(expect.any(File), "logo");
    // уходит только изменённое: нетронутые телефон, адрес, контакты и баннер в запросе не участвуют
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({
      name: "Кочевник Авто",
      theme: { brand: "#2563eb", radius: "round", logo_url: PNG_URL },
    });
  });

  it("контакты: вводятся, уходят в PATCH, пустые поля очищают значения", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/organization": () => json(200, { ...FULL, whatsapp: "77011234567", instagram: "old_name" }),
      "PATCH /admin/organization": (b) => json(200, { ...FULL, ...b }),
    });
    renderAt("/admin/settings");
    const wa = await screen.findByLabelText("WhatsApp");
    expect(wa).toHaveValue("+77011234567"); // из БД приходят цифры, показываем с плюсом
    expect(screen.getByLabelText("Instagram")).toHaveValue("old_name");

    await user.type(screen.getByLabelText("Дополнительный телефон"), "7021112233");
    await user.clear(wa);
    await user.type(wa, "+996 555 12 34 56");
    await user.clear(screen.getByLabelText("Instagram"));
    await user.type(screen.getByLabelText("Сайт"), "nomad-auto.kz");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));

    expect(await screen.findByText("Сохранено")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({
      extra_phone: "+77021112233",
      whatsapp: "+996 555 12 34 56",
      instagram: null,
      website: "nomad-auto.kz",
    });
  });

  it("контакты: неполный доп. телефон и короткий WhatsApp не отправляются", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ "GET /admin/auth/me": () => json(200, ORG), "GET /admin/organization": () => json(200, FULL) });
    renderAt("/admin/settings");
    await user.type(await screen.findByLabelText("Дополнительный телефон"), "702");
    await user.type(screen.getByLabelText("WhatsApp"), "123");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText("Введите 10 цифр номера, например 701 123 45 67")).toBeInTheDocument();
    expect(screen.getByText("Укажите номер WhatsApp: от 8 до 15 цифр")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("контакты: ошибка сервера показывается у поля", async () => {
    const user = userEvent.setup();
    mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/organization": () => json(200, FULL),
      "PATCH /admin/organization": () =>
        json(422, { detail: [{ loc: ["body", "website"], msg: "Value error, Укажите корректную ссылку на сайт" }] }),
    });
    renderAt("/admin/settings");
    await user.type(await screen.findByLabelText("Сайт"), "plain-text");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText(/корректную ссылку на сайт/)).toBeInTheDocument();
  });

  it("превью меняется в реальном времени", async () => {
    const user = userEvent.setup();
    mockApi({ "GET /admin/auth/me": () => json(200, ORG), "GET /admin/organization": () => json(200, FULL) });
    renderAt("/admin/settings");
    const name = await screen.findByLabelText("Название");
    const preview = screen.getByLabelText("Так увидит клиент");
    expect(preview.style.getPropertyValue("--brand")).toBe("");

    await user.clear(name);
    await user.type(name, "Новое имя");
    expect(screen.getByTestId("preview-name")).toHaveTextContent("Новое имя");

    await user.type(screen.getByLabelText("Фирменный цвет"), "#ff0000");
    expect(preview.style.getPropertyValue("--brand")).toMatch(/^0 100%/);
    await user.click(screen.getByRole("radio", { name: "Острые" }));
    expect(preview.style.getPropertyValue("--radius")).toBe("0.25rem");
  });

  it("блокирует неверные цвет, телефон и таймаут до запроса", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ "GET /admin/auth/me": () => json(200, ORG), "GET /admin/organization": () => json(200, FULL) });
    renderAt("/admin/settings");
    await screen.findByLabelText("Название");
    await user.type(screen.getByLabelText("Фирменный цвет"), "red");
    await user.clear(screen.getByLabelText("Телефон"));
    await user.clear(screen.getByLabelText("Сколько ждать ответа, минут"));
    await user.type(screen.getByLabelText("Сколько ждать ответа, минут"), "0");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));

    expect(screen.getByText("Цвет в формате #RRGGBB")).toBeInTheDocument();
    expect(screen.getByText("Введите 10 цифр номера, например 701 123 45 67")).toBeInTheDocument();
    expect(screen.getByText("От 1 до 1440 минут")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("баннер и логотип: стандартные, пока ничего не загружено; загрузка, ошибка и «Убрать»", async () => {
    const user = userEvent.setup({ applyAccept: false });
    const calls = mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/organization": () => json(200, { ...FULL, theme: { ...FULL.theme, logo_url: PNG_URL } }),
      "PATCH /admin/organization": (b) => json(200, { ...FULL, ...b }),
    });
    renderAt("/admin/settings");
    await screen.findByLabelText("Название");
    const preview = screen.getByLabelText("Так увидит клиент");
    expect(within(preview).getByTestId("default-banner")).toBeInTheDocument(); // баннера нет — стандартный
    expect(within(preview).queryByTestId("default-logo")).not.toBeInTheDocument(); // логотип уже загружен

    // файл не подходит → понятная ошибка, значение не меняется
    vi.mocked(fileToDataUrl).mockRejectedValueOnce(new ImageError("type"));
    await user.upload(screen.getByLabelText("Баннер"), new File(["x"], "doc.pdf", { type: "application/pdf" }));
    expect(await screen.findByText("Выберите картинку PNG, JPEG или WebP")).toBeInTheDocument();
    expect(within(preview).getByTestId("default-banner")).toBeInTheDocument();

    vi.mocked(fileToDataUrl).mockResolvedValueOnce(JPEG_URL);
    await user.upload(screen.getByLabelText("Баннер"), new File(["x"], "b.jpg", { type: "image/jpeg" }));
    expect(await screen.findByAltText("Баннер: предпросмотр")).toHaveAttribute("src", JPEG_URL);
    expect(screen.queryByText("Выберите картинку PNG, JPEG или WebP")).not.toBeInTheDocument();
    expect(within(preview).queryByTestId("default-banner")).not.toBeInTheDocument();

    // «Убрать» у логотипа возвращает стандартный
    await user.click(screen.getAllByRole("button", { name: "Убрать" })[0]);
    expect(within(preview).getByTestId("default-logo")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText("Сохранено")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body.theme).toMatchObject({ logo_url: null, banner_url: JPEG_URL });
  });

  it("автоподтверждение: тумблер прячет таймауты и уходит в PATCH", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/organization": () => json(200, FULL),
      "PATCH /admin/organization": (b) => json(200, { ...FULL, ...b }),
    });
    renderAt("/admin/settings");
    const toggle = await screen.findByRole("switch", { name: /Автоматически подтверждать записи/ });
    expect(toggle).not.toBeChecked();
    expect(screen.getByLabelText("Сколько ждать ответа, минут")).toBeInTheDocument();
    expect(screen.getByText(/Заявки ждут вашего подтверждения/)).toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toBeChecked();
    expect(screen.queryByLabelText("Сколько ждать ответа, минут")).not.toBeInTheDocument();
    expect(screen.getByText(/Клиент сразу видит/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText("Сохранено")).toBeInTheDocument();
    const body = calls.find((c) => c.method === "PATCH")?.body;
    expect(body.auto_confirm).toBe(true);
    expect(body).not.toHaveProperty("pending_timeout_minutes");
  });

  it("таймаут и действие при ручном подтверждении сохраняются", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/organization": () => json(200, FULL),
      "PATCH /admin/organization": (b) => json(200, { ...FULL, ...b }),
    });
    renderAt("/admin/settings");
    const minutes = await screen.findByLabelText("Сколько ждать ответа, минут");
    await user.clear(minutes);
    await user.type(minutes, "45");
    await user.selectOptions(screen.getByLabelText("Если не ответили вовремя"), "confirm");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText("Сохранено")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({
      pending_timeout_minutes: 45,
      pending_timeout_action: "confirm",
    });
  });

  it("часовой пояс: меняется из списка, без смены в PATCH не уходит", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/organization": () => json(200, FULL),
      "PATCH /admin/organization": (b) => json(200, { ...FULL, ...b }),
    });
    renderAt("/admin/settings");
    const select = await screen.findByLabelText("Часовой пояс");
    expect(select).toHaveValue("Asia/Almaty");
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Москва — UTC+3",
      "Минск — UTC+3",
      "Баку — UTC+4",
      "Тбилиси — UTC+4",
      "Ереван — UTC+4",
      "Казахстан — UTC+5",
      "Ташкент — UTC+5",
      "Душанбе — UTC+5",
      "Ашхабад — UTC+5",
      "Бишкек — UTC+6",
    ]);
    expect(within(select).getAllByRole("group").map((g) => g.getAttribute("label"))).toEqual(["UTC+3", "UTC+4", "UTC+5", "UTC+6"]);

    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText("Изменений нет")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false); // без изменений запроса нет

    await user.selectOptions(select, "Asia/Bishkek");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText(/Часовой пояс изменён/)).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ timezone: "Asia/Bishkek" });
  });

  it("смена часового пояса при активных записях: 409 показывается у поля", async () => {
    const user = userEvent.setup();
    mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/organization": () => json(200, FULL),
      "PATCH /admin/organization": () =>
        json(409, { detail: "Нельзя сменить часовой пояс: есть активные будущие записи (3)", code: "conflict" }),
    });
    renderAt("/admin/settings");
    await user.selectOptions(await screen.findByLabelText("Часовой пояс"), "Asia/Bishkek");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText(/есть активные будущие записи \(3\)/)).toBeInTheDocument();
    expect(screen.queryByText("Сохранено")).not.toBeInTheDocument();
  });

  it("пояс вне списка (старые данные) не ломает сохранение остального", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/organization": () => json(200, { ...FULL, timezone: "Europe/Kyiv" }),
      "PATCH /admin/organization": (b) => json(200, { ...FULL, timezone: "Europe/Kyiv", ...b }),
    });
    renderAt("/admin/settings");
    expect(await screen.findByLabelText("Часовой пояс")).toHaveValue("Europe/Kyiv");
    await user.type(screen.getByLabelText("Название"), "!");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText("Сохранено")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ name: "Nomad Auto!" });
  });

  it("422 с сервера привязывается к полю", async () => {
    const user = userEvent.setup();
    mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/organization": () => json(200, FULL),
      "PATCH /admin/organization": () => json(422, { detail: [{ loc: ["body", "address"], msg: "Value error, слишком коротко" }] }),
    });
    renderAt("/admin/settings");
    await user.type(await screen.findByLabelText("Адрес"), "2");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText("слишком коротко")).toBeInTheDocument();
    expect(screen.getByLabelText("Адрес")).toHaveAttribute("aria-invalid", "true");
  });
});

describe("валюта и телефон СТО", () => {
  it("валюта по умолчанию тенге; смена уходит в PATCH, без смены поле не отправляется", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/organization": () => json(200, FULL),
      "PATCH /admin/organization": (b) => json(200, { ...FULL, ...b }),
    });
    renderAt("/admin/settings");
    const select = await screen.findByLabelText("Валюта цен");
    expect(select).toHaveValue("KZT");
    expect(within(select).getAllByRole("option")).toHaveLength(13);
    expect(within(select).getByRole("option", { name: /₾ Грузинский лари \(GEL\)/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText("Изменений нет")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);

    await user.selectOptions(select, "RUB");
    expect(within(screen.getByLabelText("Так увидит клиент")).getByText("30 мин · 12 000 ₽")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText("Сохранено")).toBeInTheDocument();
    // смена одной валюты: в запросе только она, остальные поля формы не участвуют
    expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(1);
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ currency: "RUB" });
  });

  it("телефон не-казахстанской страны не портится при сохранении настроек", async () => {
    const user = userEvent.setup();
    const BY = { ...FULL, phone: "+375291234567", extra_phone: "+995555123456", currency: "BYN" as const };
    const calls = mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/organization": () => json(200, BY),
      "PATCH /admin/organization": (b) => json(200, { ...BY, ...b }),
    });
    renderAt("/admin/settings");
    expect(await screen.findByLabelText("Телефон")).toHaveValue("29 123 45 67");
    expect(screen.getByLabelText("Дополнительный телефон")).toHaveValue("555 12 34 56");
    expect(screen.getAllByLabelText("Код страны").map((s) => (s as HTMLSelectElement).value)).toEqual(["by", "ge"]);

    // нетронутые телефоны не отправляются: меняем только валюту
    await user.selectOptions(screen.getByLabelText("Валюта цен"), "USD");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText("Сохранено")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ currency: "USD" });

    // а изменённый уходит в E.164 своей страны
    const phone = screen.getByLabelText("Телефон");
    await user.clear(phone);
    await user.type(phone, "441234567");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(2));
    expect(calls.filter((c) => c.method === "PATCH")[1].body).toEqual({ phone: "+375441234567" });
  });

  it("услуги: цена и форма показывают символ валюты СТО, лимит 100 000 000", async () => {
    const user = userEvent.setup();
    mockApi({
      "GET /admin/auth/me": () => json(200, { ...ORG, currency: "UZS" }),
      "GET /admin/services": () =>
        json(200, [{ id: "s1", name: "Капремонт", description: null, price: 2500000, duration_minutes: 120, is_active: true }]),
    });
    renderAt("/admin/services");
    expect(await screen.findByText("2 ч · 2 500 000 сум")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Услуга/ }));
    const dialog = screen.getByRole("dialog");
    const price = within(dialog).getByLabelText("Цена, сум") as HTMLInputElement;
    await user.type(price, "1000000000");
    expect(price.value).toBe("100000000"); // не больше 9 цифр
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    expect(within(dialog).queryByText(/Цена от 0 до/)).not.toBeInTheDocument(); // 100 000 000 допустимо
    await user.clear(price);
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    expect(within(dialog).getByText("Цена от 0 до 100 000 000 сум")).toBeInTheDocument();
  });
});

describe("настройки: смена одной валюты и подсветка ошибок", () => {
  const BANNER = "Не сохранено. Проверьте:";
  const settings = (org: object, patch?: (b: any) => Response) =>
    mockApi({
      "GET /admin/auth/me": () => json(200, ORG),
      "GET /admin/organization": () => json(200, { ...FULL, ...org }),
      "PATCH /admin/organization": patch ?? ((b) => json(200, { ...FULL, ...org, ...b })),
    });
  const save = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Сохранить" }));

  it("одна лишь смена валюты: PATCH {currency}, 200, «Сохранено», без ошибок", async () => {
    const user = userEvent.setup();
    const calls = settings({});
    renderAt("/admin/settings");
    await user.selectOptions(await screen.findByLabelText("Валюта цен"), "RUB");
    await save(user);
    expect(await screen.findByText("Сохранено")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ currency: "RUB" });
    expect(screen.queryByText(new RegExp(BANNER))).not.toBeInTheDocument();
    expect(screen.queryByText("Проверьте заполненные поля")).not.toBeInTheDocument();
  });

  it("пустые необязательные поля не мешают сохранению, а очистка заполненных уходит как null", async () => {
    const user = userEvent.setup();
    const calls = settings({ instagram: "old_name", website: "https://old.kz", whatsapp: "77011234567" });
    renderAt("/admin/settings");
    await user.selectOptions(await screen.findByLabelText("Валюта цен"), "EUR");
    await save(user);
    expect(await screen.findByText("Сохранено")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ currency: "EUR" }); // контакты не тронуты

    await user.clear(screen.getByLabelText("Instagram"));
    await user.clear(screen.getByLabelText("WhatsApp"));
    await save(user);
    await waitFor(() => expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(2));
    expect(calls.filter((c) => c.method === "PATCH")[1].body).toEqual({ instagram: null, whatsapp: null });
  });

  it("старое некорректное значение в БД не блокирует смену валюты", async () => {
    const user = userEvent.setup();
    const calls = settings({ phone: "+7701", extra_phone: "+7702", whatsapp: "123" });
    renderAt("/admin/settings");
    await user.selectOptions(await screen.findByLabelText("Валюта цен"), "GEL");
    await save(user);
    expect(await screen.findByText("Сохранено")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ currency: "GEL" });
  });

  it("локальная ошибка: поле подсвечено, текст под ним, в сообщении назван блок, фокус на поле, запроса нет", async () => {
    const user = userEvent.setup();
    const calls = settings({});
    renderAt("/admin/settings");
    const phone = await screen.findByLabelText("Телефон");
    await user.clear(phone);
    await user.type(phone, "701");
    await save(user);

    expect(phone).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Введите 10 цифр номера, например 701 123 45 67")).toBeInTheDocument();
    expect(screen.getByText(`${BANNER} Профиль (Телефон)`)).toBeInTheDocument();
    expect(phone).toHaveFocus();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("422 по телефону: красное поле, текст сервера под ним, блок «Профиль» в сообщении", async () => {
    const user = userEvent.setup();
    settings({}, () =>
      json(422, { detail: [{ loc: ["body", "phone"], msg: "Value error, Укажите номер в международном формате" }] }),
    );
    renderAt("/admin/settings");
    const phone = await screen.findByLabelText("Телефон");
    await user.clear(phone);
    await user.type(phone, "7011234568");
    await save(user);

    expect(await screen.findByText("Укажите номер в международном формате")).toBeInTheDocument();
    expect(phone).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(`${BANNER} Профиль (Телефон)`)).toBeInTheDocument();
    expect(screen.queryByText(/Проверьте заполненные поля/)).not.toBeInTheDocument();
  });

  it("422 по валюте (старый сервер без поля currency): ошибка у «Валюта цен» и в блоке «Профиль»", async () => {
    const user = userEvent.setup();
    settings({}, () => json(422, { detail: [{ loc: ["body", "currency"], msg: "Extra inputs are not permitted" }] }));
    renderAt("/admin/settings");
    await user.selectOptions(await screen.findByLabelText("Валюта цен"), "RUB");
    await save(user);

    expect(await screen.findByText("Extra inputs are not permitted")).toBeInTheDocument();
    expect(screen.getByLabelText("Валюта цен")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(`${BANNER} Профиль (Валюта цен)`)).toBeInTheDocument();
    expect(screen.getByLabelText("Валюта цен")).toHaveFocus();
  });

  it("несколько блоков: перечислены в порядке страницы, фокус на первом проблемном поле", async () => {
    const user = userEvent.setup();
    settings({}, () =>
      json(422, {
        detail: [
          { loc: ["body", "whatsapp"], msg: "Value error, Укажите номер WhatsApp" },
          { loc: ["body", "address"], msg: "Value error, слишком коротко" },
          { loc: ["body", "theme", "brand"], msg: "Value error, Цвет в формате #RRGGBB" },
        ],
      }),
    );
    renderAt("/admin/settings");
    await user.type(await screen.findByLabelText("Адрес"), "!");
    await user.type(screen.getByLabelText("WhatsApp"), "+7 701 123 45 67");
    await user.type(screen.getByLabelText("Фирменный цвет"), "#2563EB");
    await save(user);

    expect(
      await screen.findByText(`${BANNER} Профиль (Адрес); Контакты и соцсети (WhatsApp); Оформление (Фирменный цвет)`),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Адрес")).toHaveFocus(); // первое поле на странице, а не первое в ответе сервера
    for (const label of ["WhatsApp", "Фирменный цвет"]) expect(screen.getByLabelText(label)).toHaveAttribute("aria-invalid", "true");
  });

  it("422 по полю без собственного ввода: имя поля и текст попадают в сообщение, а не в общую фразу", async () => {
    const user = userEvent.setup();
    settings({}, () =>
      json(422, {
        detail: [
          { loc: ["body", "slot_step_minutes"], msg: "Input should be greater than or equal to 5" },
          { loc: ["body", "mystery"], msg: "boom" },
        ],
      }),
    );
    renderAt("/admin/settings");
    await user.selectOptions(await screen.findByLabelText("Валюта цен"), "USD");
    await save(user);
    expect(
      await screen.findByText(
        `${BANNER} Подтверждение записей (Шаг слотов: Input should be greater than or equal to 5); Настройки (mystery: boom)`,
      ),
    ).toBeInTheDocument();
  });

  it("не 422: сообщение об ошибке без разметки по полям", async () => {
    const user = userEvent.setup();
    settings({}, () => json(500, { detail: "Сервер недоступен" }));
    renderAt("/admin/settings");
    await user.selectOptions(await screen.findByLabelText("Валюта цен"), "USD");
    await save(user);
    expect(await screen.findByText("Не удалось сохранить: Сервер недоступен")).toBeInTheDocument();
    expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
  });
});
