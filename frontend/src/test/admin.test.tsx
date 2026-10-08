import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getToken, setToken } from "@/lib/adminSession";
import { todayInTz } from "@/lib/dates";
import AdminLayout from "@/pages/admin/AdminLayout";
import AuthPage from "@/pages/admin/AuthPage";
import BookingsPage from "@/pages/admin/BookingsPage";
import LoginPage from "@/pages/admin/LoginPage";
import { suggestTime } from "@/components/admin/QuickBookingSheet";
import type { AdminBay, AdminBooking, AdminOrganization, AdminService } from "@/types";

const TZ = "Asia/Almaty";
const TODAY = todayInTz(TZ);

const ORG: AdminOrganization = { id: "o1", name: "Nomad Auto", slug: "nomad-auto", timezone: TZ, currency: "KZT" };
const BAYS: AdminBay[] = [
  { id: "bay1", name: "Пост 1", is_active: true, sort_order: 1 },
  { id: "bay2", name: "Пост 2", is_active: true, sort_order: 2 },
  { id: "bay3", name: "Старый пост", is_active: false, sort_order: 3 },
];
const SERVICES: AdminService[] = [
  { id: "s1", name: "Замена масла", description: null, price: 12000, duration_minutes: 30, is_active: true },
  { id: "s2", name: "Скрытая услуга", description: null, price: 1000, duration_minutes: 30, is_active: false },
];

const booking = (over: Partial<AdminBooking>): AdminBooking => ({
  id: "b1",
  status: "pending",
  source: "client_widget",
  start_time: `${TODAY}T10:00:00+05:00`,
  end_time: `${TODAY}T10:30:00+05:00`,
  service: { id: "s1", name: "Замена масла", price: 12000, duration_minutes: 30 },
  work_bay: { id: "bay1", name: "Пост 1" },
  client_name: "Болат",
  client_phone: "+77011234567",
  car_brand_model: "Toyota Camry 70",
  car_plate: "123ABC02",
  comment: null,
  created_at: `${TODAY}T08:00:00+05:00`,
  ...over,
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

type Route = (url: URL, init: RequestInit | undefined, body: any) => Response | Promise<Response>;

function mockApi(routes: Record<string, Route>) {
  const calls: { method: string; path: string; url: URL; body?: any; auth?: string }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const path = url.pathname.replace("/api/v1", "");
    calls.push({ method, path, url, body, auth: headers.Authorization });
    const route = routes[`${method} ${path}`] ?? routes[`${method} ${path.replace(/\/bookings\/[^/]+\/status$/, "/bookings/:id/status")}`];
    if (!route) return json(404, { detail: `no mock for ${method} ${path}` });
    return route(url, init, body);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

const baseRoutes = (bookings: AdminBooking[] = []): Record<string, Route> => ({
  "GET /admin/auth/me": () => json(200, ORG),
  "GET /admin/work-bays": () => json(200, BAYS),
  "GET /admin/services": () => json(200, SERVICES),
  "GET /admin/bookings": () => json(200, bookings),
});

const renderAdmin = (path = "/admin") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/auth" element={<AuthPage />} />
        <Route path="/admin/login" element={<LoginPage />} />
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<BookingsPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe("вход по magic-ссылке", () => {
  it("обменивает токен на JWT, сохраняет его и открывает админку", async () => {
    const { calls } = mockApi({
      "POST /admin/auth/verify-magic-link": () => json(200, { access_token: "jwt-1", token_type: "bearer", expires_in: 43200 }),
      ...baseRoutes(),
    });
    renderAdmin("/admin/auth?token=magic-token-123456");

    expect(await screen.findByRole("heading", { name: /Сегодня/ })).toBeInTheDocument();
    expect(getToken()).toBe("jwt-1");
    expect(calls[0].body).toEqual({ token: "magic-token-123456" });
    // дальше запросы идут уже с Bearer
    expect(calls.find((c) => c.path === "/admin/auth/me")?.auth).toBe("Bearer jwt-1");
  });

  it("показывает ошибку, если ссылка устарела, и не сохраняет сессию", async () => {
    mockApi({ "POST /admin/auth/verify-magic-link": () => json(401, { detail: "Ссылка недействительна" }) });
    renderAdmin("/admin/auth?token=magic-token-123456");

    expect(await screen.findByText("Ссылка не сработала")).toBeInTheDocument();
    expect(getToken()).toBeNull();
  });

  it("без токена в ссылке объясняет, что делать", async () => {
    mockApi({});
    renderAdmin("/admin/auth");
    expect(await screen.findByText(/нет токена/)).toBeInTheDocument();
  });
});

describe("защита админки", () => {
  it("без сессии отправляет на страницу входа", async () => {
    mockApi({});
    renderAdmin();
    expect(await screen.findByText("Вход для мастера")).toBeInTheDocument();
  });

  it("на странице входа есть кнопка «Открыть Telegram-бота», которая сразу просит у бота ссылку входа", async () => {
    mockApi({ "GET /public-config": () => json(200, { telegram_bot_username: "autoslot_bot" }) });
    renderAdmin();
    const link = await screen.findByRole("link", { name: "Открыть Telegram-бота" });
    expect(link).toHaveAttribute("href", "https://t.me/autoslot_bot?start=login");
    expect(screen.getByText(/остаётесь в системе 30 дней/)).toBeInTheDocument();
  });

  it("если имя бота на сервере не задано — остаётся текстовая инструкция с /login", async () => {
    mockApi({ "GET /public-config": () => json(200, { telegram_bot_username: null }) });
    renderAdmin();
    expect(await screen.findByText(/отправьте команду \/login/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Открыть Telegram-бота" })).not.toBeInTheDocument();
  });

  it("при 401 сбрасывает сессию и показывает, что она закончилась", async () => {
    setToken("expired");
    mockApi({ "GET /admin/auth/me": () => json(401, { detail: "Недействительный токен" }) });
    renderAdmin();

    expect(await screen.findByText("Вход для мастера")).toBeInTheDocument();
    expect(screen.getByText(/Сессия закончилась/)).toBeInTheDocument();
    expect(getToken()).toBeNull();
  });

  it("выход очищает токен", async () => {
    setToken("jwt");
    mockApi(baseRoutes());
    const user = userEvent.setup();
    renderAdmin();

    await user.click(await screen.findByRole("button", { name: "Выйти" }));
    expect(getToken()).toBeNull();
    expect(await screen.findByText("Вход для мастера")).toBeInTheDocument();
  });

  it("сетевая ошибка при проверке профиля даёт кнопку «Повторить», а не выход", async () => {
    setToken("jwt");
    let first = true;
    mockApi({
      ...baseRoutes(),
      "GET /admin/auth/me": () => {
        if (first) {
          first = false;
          return json(500, { detail: "Сервер недоступен" });
        }
        return json(200, ORG);
      },
    });
    const user = userEvent.setup();
    renderAdmin();

    await user.click(await screen.findByRole("button", { name: "Повторить" }));
    expect(await screen.findByRole("heading", { name: /Сегодня/ })).toBeInTheDocument();
    expect(getToken()).toBe("jwt");
  });
});

describe("экран записей", () => {
  beforeEach(() => setToken("jwt"));

  it("группирует записи по постам, сортирует по времени и показывает пустой пост", async () => {
    mockApi(
      baseRoutes([
        booking({ id: "b2", client_name: "Серик", start_time: `${TODAY}T14:00:00+05:00`, end_time: `${TODAY}T14:30:00+05:00` }),
        booking({ id: "b1", client_name: "Болат" }),
        booking({ id: "b3", client_name: "Айгуль", work_bay: { id: "bay2", name: "Пост 2" }, status: "confirmed" }),
      ]),
    );
    renderAdmin();

    const bay1 = await screen.findByRole("region", { name: "Пост 1" });
    const names = within(bay1)
      .getAllByRole("article")
      .map((a) => a.getAttribute("aria-label"));
    expect(names).toEqual(["10:00 Болат", "14:00 Серик"]);
    expect(within(screen.getByRole("region", { name: "Пост 2" })).getByText("Айгуль")).toBeInTheDocument();
    // архивный пост без записей не показываем
    expect(screen.queryByRole("region", { name: "Старый пост" })).not.toBeInTheDocument();
    expect(screen.getByText("3 записи")).toBeInTheDocument();
  });

  it("запрашивает записи выбранного дня и переключается на завтра", async () => {
    const { calls } = mockApi(baseRoutes());
    const user = userEvent.setup();
    renderAdmin();

    await screen.findByText("На этот день записей нет");
    expect(calls.find((c) => c.path === "/admin/bookings")?.url.searchParams.get("from_date")).toBe(TODAY);

    await user.click(screen.getByRole("button", { name: "Завтра" }));
    await waitFor(() => {
      const last = calls.filter((c) => c.path === "/admin/bookings").at(-1)!;
      expect(last.url.searchParams.get("from_date")).not.toBe(TODAY);
      expect(last.url.searchParams.get("from_date")).toBe(last.url.searchParams.get("to_date"));
    });
    expect(await screen.findByRole("heading", { name: /Завтра/ })).toBeInTheDocument();
  });

  it("подтверждает заявку одним нажатием и обновляет карточку", async () => {
    const { calls } = mockApi({
      ...baseRoutes([booking({})]),
      "PATCH /admin/bookings/:id/status": (_u, _i, body) => json(200, booking({ status: body.status })),
    });
    const user = userEvent.setup();
    renderAdmin();

    await user.click(await screen.findByRole("button", { name: "Подтвердить" }));

    expect(await screen.findByText("Подтверждена")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "confirmed" });
    // у подтверждённой появилось «Завершить»
    expect(screen.getByRole("button", { name: "Завершить" })).toBeInTheDocument();
  });

  it("отмену подтверждённой записи просит подтвердить, «Нет» ничего не отправляет", async () => {
    const { calls } = mockApi({
      ...baseRoutes([booking({ status: "confirmed" })]),
      "PATCH /admin/bookings/:id/status": (_u, _i, body) => json(200, booking({ status: body.status })),
    });
    const user = userEvent.setup();
    renderAdmin();

    await user.click(await screen.findByRole("button", { name: "Отменить" }));
    expect(screen.getByText("Отменить эту запись?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Нет" }));
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Отменить" }));
    await user.click(screen.getByRole("button", { name: "Да" }));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "cancelled" });
    // отменённая уходит под переключатель
    expect(await screen.findByRole("button", { name: /Показать отменённые/ })).toBeInTheDocument();
  });

  it("при конфликте статуса (409) показывает причину и перезагружает список", async () => {
    const { calls } = mockApi({
      ...baseRoutes([booking({})]),
      "PATCH /admin/bookings/:id/status": () => json(409, { detail: "Нельзя перевести", code: "invalid_transition" }),
    });
    const user = userEvent.setup();
    renderAdmin();

    await user.click(await screen.findByRole("button", { name: "Подтвердить" }));
    expect(await screen.findByText(/Статус записи уже изменился/)).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.path === "/admin/bookings").length).toBe(2));
  });

  it("ошибка загрузки записей даёт «Повторить»", async () => {
    let fail = true;
    mockApi({
      ...baseRoutes(),
      "GET /admin/bookings": () => (fail ? json(500, { detail: "Сбой" }) : json(200, [])),
    });
    const user = userEvent.setup();
    renderAdmin();

    await screen.findByText(/Не удалось загрузить записи/);
    fail = false;
    await user.click(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByText("На этот день записей нет")).toBeInTheDocument();
  });
});

describe("быстрая запись", () => {
  beforeEach(() => setToken("jwt"));

  async function openSheet(user: ReturnType<typeof userEvent.setup>) {
    await screen.findByText("На этот день записей нет");
    await user.click(screen.getByRole("button", { name: /Запись/ }));
    return await screen.findByRole("dialog", { name: "Новая запись" });
  }

  it("не отправляет пустую форму и подсвечивает поля", async () => {
    const { calls } = mockApi(baseRoutes());
    const user = userEvent.setup();
    renderAdmin();
    const dialog = await openSheet(user);

    await user.click(within(dialog).getByRole("button", { name: /Записать/ }));

    expect(within(dialog).getByText("Выберите услугу")).toBeInTheDocument();
    // клиент необязателен: пустые имя, телефон и авто ошибкой не считаются
    expect(within(dialog).queryByText(/минимум 2 буквы/)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/Введите 10 цифр/)).not.toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("клиента с улицы записывает одной услугой: имя, телефон и авто не нужны", async () => {
    const { calls } = mockApi({
      ...baseRoutes(),
      "POST /admin/bookings/quick": () =>
        json(201, booking({ status: "confirmed", source: "manual_admin", client_name: "Клиент с улицы", client_phone: null, car_brand_model: null, car_plate: null })),
    });
    const user = userEvent.setup();
    renderAdmin();
    const dialog = await openSheet(user);

    expect(within(dialog).getByLabelText("Имя клиента")).toHaveAttribute("placeholder", "Клиент с улицы");
    await user.selectOptions(within(dialog).getByLabelText("Услуга"), "s1");
    await user.click(within(dialog).getByRole("button", { name: /Записать/ }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({
      service_id: "s1",
      client_name: null,
      client_phone: null,
      car_brand_model: null,
      car_plate: null,
    });
  });

  it("начатый, но недописанный телефон не отправляет", async () => {
    const { calls } = mockApi(baseRoutes());
    const user = userEvent.setup();
    renderAdmin();
    const dialog = await openSheet(user);

    await user.selectOptions(within(dialog).getByLabelText("Услуга"), "s1");
    await user.type(within(dialog).getByLabelText("Телефон"), "70112");
    await user.click(within(dialog).getByRole("button", { name: /Записать/ }));

    expect(within(dialog).getByText(/Введите 10 цифр/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("предлагает только активные услуги и посты", async () => {
    mockApi(baseRoutes());
    const user = userEvent.setup();
    renderAdmin();
    const dialog = await openSheet(user);

    const options = (label: string) =>
      within(within(dialog).getByLabelText(label)).getAllByRole("option").map((o) => o.textContent);
    expect(options("Услуга").join("|")).toContain("Замена масла");
    expect(options("Услуга").join("|")).not.toContain("Скрытая");
    expect(options("Пост")).toEqual(["Любой свободный", "Пост 1", "Пост 2"]);
  });

  it("отправляет запись с нормализованным телефоном и обновляет список", async () => {
    let created = false;
    const { calls } = mockApi({
      ...baseRoutes(),
      "GET /admin/bookings": () => json(200, created ? [booking({ status: "confirmed", source: "manual_admin" })] : []),
      "POST /admin/bookings/quick": () => {
        created = true;
        return json(201, booking({ status: "confirmed", source: "manual_admin" }));
      },
    });
    const user = userEvent.setup();
    renderAdmin();
    const dialog = await openSheet(user);

    await user.selectOptions(within(dialog).getByLabelText("Услуга"), "s1");
    await user.selectOptions(within(dialog).getByLabelText("Пост"), "bay2");
    await user.clear(within(dialog).getByLabelText("Время"));
    await user.type(within(dialog).getByLabelText("Время"), "11:30");
    await user.type(within(dialog).getByLabelText("Имя клиента"), "Болат");
    await user.type(within(dialog).getByLabelText("Телефон"), "7011234567");
    await user.type(within(dialog).getByLabelText("Автомобиль"), "Toyota Camry 70");
    await user.type(within(dialog).getByLabelText("Госномер"), "123abc02");
    await user.click(within(dialog).getByRole("button", { name: /Записать/ }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      service_id: "s1",
      date: TODAY,
      time: "11:30",
      work_bay_id: "bay2",
      client_name: "Болат",
      client_phone: "+77011234567",
      car_brand_model: "Toyota Camry 70",
      car_plate: "123ABC02",
      comment: null,
    });
    expect(await screen.findByText("Подтверждена")).toBeInTheDocument();
  });

  it("принимает международный телефон и иностранный госномер", async () => {
    const { calls } = mockApi({
      ...baseRoutes(),
      "POST /admin/bookings/quick": () => json(201, booking({ status: "confirmed", source: "manual_admin" })),
    });
    const user = userEvent.setup();
    renderAdmin();
    const dialog = await openSheet(user);

    await user.selectOptions(within(dialog).getByLabelText("Услуга"), "s1");
    await user.type(within(dialog).getByLabelText("Имя клиента"), "Бекзат");
    await user.selectOptions(within(dialog).getByLabelText("Код страны"), "kg");
    await user.type(within(dialog).getByLabelText("Телефон"), "555123456");
    await user.type(within(dialog).getByLabelText("Автомобиль"), "Lada Vesta");
    await user.click(within(dialog).getByRole("button", { name: "Иностранный / нестандартный номер" }));
    await user.type(within(dialog).getByLabelText("Госномер"), "b 123 abc");
    await user.click(within(dialog).getByRole("button", { name: /Записать/ }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({
      client_phone: "+996555123456",
      car_plate: "B 123 ABC",
    });
  });

  it("при занятом времени (409) остаётся в форме и объясняет почему", async () => {
    mockApi({
      ...baseRoutes(),
      "POST /admin/bookings/quick": () => json(409, { detail: "Занято", code: "slot_unavailable" }),
    });
    const user = userEvent.setup();
    renderAdmin();
    const dialog = await openSheet(user);

    await user.selectOptions(within(dialog).getByLabelText("Услуга"), "s1");
    await user.type(within(dialog).getByLabelText("Имя клиента"), "Болат");
    await user.type(within(dialog).getByLabelText("Телефон"), "7011234567");
    await user.type(within(dialog).getByLabelText("Автомобиль"), "Toyota Camry");
    await user.click(within(dialog).getByRole("button", { name: /Записать/ }));

    expect(await within(dialog).findByText(/уже занято/)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("закрывается по Escape", async () => {
    mockApi(baseRoutes());
    const user = userEvent.setup();
    renderAdmin();
    await openSheet(user);

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("suggestTime", () => {
  const at = (iso: string) => new Date(iso);
  it("на сегодня — ближайший получас", () => {
    // 10:12 по Алматы (UTC+5) = 05:12Z
    expect(suggestTime(TODAY, TODAY, TZ, at("2026-01-15T05:12:00Z"))).toBe("10:30");
    expect(suggestTime(TODAY, TODAY, TZ, at("2026-01-15T05:30:00Z"))).toBe("11:00");
  });
  it("не уходит за полночь", () => {
    expect(suggestTime(TODAY, TODAY, TZ, at("2026-01-15T18:50:00Z"))).toBe("23:30");
  });
  it("на другой день — утро", () => {
    expect(suggestTime("2099-01-01", TODAY, TZ)).toBe("09:00");
  });
});
