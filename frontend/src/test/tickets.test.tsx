import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearSlotsCache } from "@/api/public";
import { addDays, todayInTz } from "@/lib/dates";
import { removeTicket, saveTicket, upcomingTickets } from "@/lib/tickets";
import BookingPage from "@/pages/client/BookingPage";
import TicketPage from "@/pages/client/TicketPage";
import type { BookingCreated, BookingPublic, OrganizationPublic } from "@/types";

const TZ = "Asia/Almaty";
const TOMORROW = addDays(todayInTz(TZ), 1);
const TOKEN = "tok_test_123";

const ORG: OrganizationPublic = {
  name: "Nomad Auto",
  slug: "test-sto",
  phone: "+77011234567",
  address: "Алматы, ул. Розыбакиева, 1",
  city: "Алматы",
  timezone: TZ,
  auto_confirm: false,
  services: [{ id: "s1", name: "Замена масла и фильтров", description: null, price: 12000, duration_minutes: 30 }],
};

const BOOKING: BookingPublic = {
  id: "b1",
  status: "pending",
  start_time: `${TOMORROW}T09:30:00+05:00`,
  end_time: `${TOMORROW}T10:00:00+05:00`,
  service_name: "Замена масла и фильтров",
  service_price: 12000,
  organization_name: "Nomad Auto",
  organization_address: ORG.address,
  organization_phone: ORG.phone,
  car_brand_model: "Toyota Camry 70, 2021",
  car_plate: "123ABC02",
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function mockApi(opts: { ticket?: () => Response; cancel?: () => Response } = {}) {
  const calls: { method: string; path: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      calls.push({ method: init?.method ?? "GET", path: url.pathname });
      if (url.pathname.endsWith("/cancel")) return (opts.cancel ?? (() => json(200, { ...BOOKING, status: "cancelled" })))();
      if (url.pathname.includes("/bookings/")) return (opts.ticket ?? (() => json(200, BOOKING)))();
      if (url.pathname.endsWith("/slots"))
        return json(200, { date: url.searchParams.get("date"), service_id: "s1", timezone: TZ, slots: ["09:30"] });
      if (url.pathname.endsWith("/book")) return json(201, { ...BOOKING, manage_token: TOKEN } satisfies BookingCreated);
      return json(200, ORG);
    }),
  );
  return calls;
}

const renderTicket = () =>
  render(
    <MemoryRouter initialEntries={[`/b/test-sto/t/${TOKEN}`]}>
      <Routes>
        <Route path="/b/:slug/t/:token" element={<TicketPage />} />
        <Route path="/b/:slug" element={<h1>главная</h1>} />
      </Routes>
    </MemoryRouter>,
  );

const renderHome = () =>
  render(
    <MemoryRouter initialEntries={["/b/test-sto"]}>
      <Routes>
        <Route path="/b/:slug" element={<BookingPage />} />
        <Route path="/b/:slug/t/:token" element={<h1>страница талона</h1>} />
      </Routes>
    </MemoryRouter>,
  );

const stored = (over: Partial<Parameters<typeof saveTicket>[1]> = {}) => ({
  token: TOKEN,
  start_time: BOOKING.start_time,
  end_time: BOOKING.end_time,
  service_name: BOOKING.service_name,
  ...over,
});

beforeEach(() => {
  clearSlotsCache();
  vi.unstubAllGlobals();
});

describe("хранилище талонов", () => {
  it("показывает только не закончившиеся записи, ближайшая первой, без дублей", () => {
    saveTicket("s", stored({ token: "late", start_time: `${TOMORROW}T15:00:00+05:00`, end_time: `${TOMORROW}T15:30:00+05:00` }));
    saveTicket("s", stored({ token: "old", start_time: "2020-01-01T10:00:00+05:00", end_time: "2020-01-01T10:30:00+05:00" }));
    saveTicket("s", stored({ token: "soon" }));
    saveTicket("s", stored({ token: "soon" }));
    expect(upcomingTickets("s").map((x) => x.token)).toEqual(["soon", "late"]);
    removeTicket("s", "soon");
    expect(upcomingTickets("s").map((x) => x.token)).toEqual(["late"]);
    expect(upcomingTickets("other")).toEqual([]); // у каждого СТО свой список
  });

  it("переживает испорченное содержимое localStorage", () => {
    localStorage.setItem("autoslot:tickets:s", "{не json");
    expect(upcomingTickets("s")).toEqual([]);
  });
});

describe("страница талона", () => {
  it("показывает запись по ссылке и обновляет список на устройстве", async () => {
    mockApi();
    renderTicket();
    expect(await screen.findByRole("heading", { name: "Заявка отправлена" })).toBeInTheDocument();
    expect(screen.getByText("09:30 – 10:00")).toBeInTheDocument();
    expect(screen.getByText("Toyota Camry 70, 2021")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Скопировать ссылку/ })).toBeInTheDocument();
    expect(upcomingTickets("test-sto")[0].token).toBe(TOKEN); // ссылку открыли с другого устройства — теперь она и здесь
  });

  it("отмена с подтверждением: освобождает запись и убирает её с главной", async () => {
    const user = userEvent.setup();
    const calls = mockApi();
    saveTicket("test-sto", stored());
    renderTicket();

    await user.click(await screen.findByRole("button", { name: "Отменить запись" }));
    expect(calls.some((c) => c.path.endsWith("/cancel"))).toBe(false); // первый тап только спрашивает
    await user.click(screen.getByRole("button", { name: "Да, отменить" }));

    expect(await screen.findByRole("heading", { name: "Запись отменена" })).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "POST" && c.path.endsWith(`/bookings/${TOKEN}/cancel`))).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Отменить запись" })).not.toBeInTheDocument();
    expect(upcomingTickets("test-sto")).toEqual([]);
  });

  it("«Не отменять» закрывает вопрос без запроса", async () => {
    const user = userEvent.setup();
    const calls = mockApi();
    renderTicket();
    await user.click(await screen.findByRole("button", { name: "Отменить запись" }));
    await user.click(screen.getByRole("button", { name: "Не отменять" }));
    expect(screen.getByRole("button", { name: "Отменить запись" })).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("ошибка отмены показывается, запись остаётся активной", async () => {
    const user = userEvent.setup();
    mockApi({ cancel: () => json(409, { detail: "Запись уже началась. Позвоните в СТО", code: "invalid_transition" }) });
    renderTicket();
    await user.click(await screen.findByRole("button", { name: "Отменить запись" }));
    await user.click(screen.getByRole("button", { name: "Да, отменить" }));
    expect(await screen.findByText("Запись уже началась. Позвоните в СТО")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Заявка отправлена" })).toBeInTheDocument();
  });

  it("неверная ссылка: 404 и забытый токен", async () => {
    mockApi({ ticket: () => json(404, { detail: "Запись не найдена", code: "not_found" }) });
    saveTicket("test-sto", stored());
    renderTicket();
    expect(await screen.findByRole("heading", { name: "Запись не найдена" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Записаться заново" })).toHaveAttribute("href", "/b/test-sto");
    expect(upcomingTickets("test-sto")).toEqual([]);
  });

  it("уже отменённая запись открывается без кнопки отмены", async () => {
    mockApi({ ticket: () => json(200, { ...BOOKING, status: "cancelled" }) });
    renderTicket();
    expect(await screen.findByRole("heading", { name: "Запись отменена" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Отменить запись" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Скопировать ссылку/ })).not.toBeInTheDocument();
  });
});

describe("главная: плашка с записью", () => {
  it("вернувшийся клиент видит ближайшую запись и ссылку на талон", async () => {
    mockApi();
    saveTicket("test-sto", stored());
    renderHome();
    expect(await screen.findByText(/У вас есть запись завтра/)).toHaveTextContent("в 09:30");
    expect(screen.getByRole("link", { name: "Посмотреть талон" })).toHaveAttribute("href", `/b/test-sto/t/${TOKEN}`);
  });

  it("без записей плашки нет", async () => {
    mockApi();
    renderHome();
    await screen.findByRole("heading", { name: "Выберите услугу" });
    expect(screen.queryByText(/У вас есть запись/)).not.toBeInTheDocument();
  });

  it("после записи токен сохраняется на устройстве", async () => {
    const user = userEvent.setup();
    mockApi();
    renderHome();
    await user.click(await screen.findByRole("button", { name: /Замена масла/ }));
    await user.click(await screen.findByRole("button", { name: "09:30" }));
    await user.click(screen.getByRole("button", { name: "Далее" }));
    await user.type(await screen.findByLabelText("Как к вам обращаться"), "Болат");
    await user.type(screen.getByLabelText("Телефон"), "8 701 123 45 67");
    await user.type(screen.getByLabelText("Автомобиль"), "Toyota Camry 70, 2021");
    await user.click(screen.getByRole("button", { name: "Записаться" }));

    expect(await screen.findByRole("button", { name: /Скопировать ссылку/ })).toBeInTheDocument();
    await waitFor(() => expect(upcomingTickets("test-sto")[0]?.token).toBe(TOKEN));
  });
});
