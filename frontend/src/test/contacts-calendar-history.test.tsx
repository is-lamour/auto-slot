import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CalendarMenu } from "@/components/booking/CalendarMenu";
import { OrgHeader } from "@/components/booking/OrgHeader";
import { setToken } from "@/lib/adminSession";
import { googleCalendarUrl } from "@/lib/calendar";
import { contactLinks } from "@/lib/contacts";
import { addDays, todayInTz } from "@/lib/dates";
import { DEFAULT_TIMEZONE, TIMEZONES } from "@/lib/timezones";
import AdminLayout from "@/pages/admin/AdminLayout";
import BookingsPage from "@/pages/admin/BookingsPage";
import HistoryPage from "@/pages/admin/HistoryPage";
import type { AdminBooking, OrganizationPublic } from "@/types";

vi.mock("@/lib/ics", async (orig) => ({ ...(await orig<typeof import("@/lib/ics")>()), addToCalendar: vi.fn() }));
import { addToCalendar } from "@/lib/ics";

const TZ = "Asia/Almaty";
const TODAY = todayInTz(TZ);

// ───────────────────────────── таймзоны ─────────────────────────────

describe("часовые пояса", () => {
  it("единый список СНГ по возрастанию UTC (зеркало ALLOWED_TIMEZONES на backend), без городов РК", () => {
    expect(TIMEZONES.map((z) => z.value)).toEqual([
      "Europe/Moscow",
      "Europe/Minsk",
      "Asia/Baku",
      "Asia/Tbilisi",
      "Asia/Yerevan",
      "Asia/Almaty",
      "Asia/Tashkent",
      "Asia/Dushanbe",
      "Asia/Ashgabat",
      "Asia/Bishkek",
    ]);
    expect(TIMEZONES.find((z) => z.value === DEFAULT_TIMEZONE)?.label).toBe("Казахстан — UTC+5");
    // подпись «UTC+N» совпадает с группой, в которой пояс показан
    for (const z of TIMEZONES) expect(z.label.endsWith(`UTC+${z.offset}`)).toBe(true);
  });
});

// ───────────────────────────── календарь ─────────────────────────────

const EVENT = {
  id: "b1",
  title: "Замена масла, Nomad Auto",
  startIso: "2030-01-15T10:00:00+05:00",
  endIso: "2030-01-15T10:30:00+05:00",
  location: "Алматы, ул. Тестовая 1",
  description: "Телефон СТО: +77011234567",
};

describe("ссылка Google Календаря", () => {
  it("строит TEMPLATE-ссылку с UTC-временем, местом и описанием", () => {
    const url = new URL(googleCalendarUrl(EVENT));
    expect(url.origin + url.pathname).toBe("https://calendar.google.com/calendar/render");
    expect(url.searchParams.get("action")).toBe("TEMPLATE");
    expect(url.searchParams.get("text")).toBe("Замена масла, Nomad Auto");
    expect(url.searchParams.get("dates")).toBe("20300115T050000Z/20300115T053000Z");
    expect(url.searchParams.get("location")).toBe("Алматы, ул. Тестовая 1");
    expect(url.searchParams.get("details")).toBe("Телефон СТО: +77011234567");
  });

  it("без описания параметра details нет", () => {
    expect(new URL(googleCalendarUrl({ ...EVENT, description: undefined })).searchParams.has("details")).toBe(false);
  });
});

describe("меню «В календарь»", () => {
  beforeEach(() => vi.mocked(addToCalendar).mockClear());

  it("по клику открывает два пункта; Google — прямая ссылка без скачивания", async () => {
    const user = userEvent.setup();
    render(<CalendarMenu event={EVENT} />);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "В календарь" }));
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual(["Google Календарь", "Apple / Outlook (.ics)"]);

    const google = screen.getByRole("menuitem", { name: "Google Календарь" });
    expect(google).toHaveAttribute("href", googleCalendarUrl(EVENT));
    expect(google).toHaveAttribute("target", "_blank");
    expect(google).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(addToCalendar).not.toHaveBeenCalled();
  });

  it(".ics скачивается как раньше и закрывает меню", async () => {
    const user = userEvent.setup();
    render(<CalendarMenu event={EVENT} />);
    await user.click(screen.getByRole("button", { name: "В календарь" }));
    await user.click(screen.getByRole("menuitem", { name: "Apple / Outlook (.ics)" }));
    expect(addToCalendar).toHaveBeenCalledWith(EVENT);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("закрывается по Escape и по клику вне меню", async () => {
    const user = userEvent.setup();
    render(
      <div>
        <CalendarMenu event={EVENT} />
        <p>вне меню</p>
      </div>,
    );
    const button = screen.getByRole("button", { name: "В календарь" });
    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await user.click(button);
    await user.click(screen.getByText("вне меню"));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});

// ───────────────────────────── контакты в шапке ─────────────────────────────

const ORG: OrganizationPublic = {
  name: "Nomad Auto",
  slug: "nomad-auto",
  phone: "+77011234567",
  address: "Алматы, ул. Розыбакиева, 1",
  city: "Алматы",
  timezone: TZ,
  auto_confirm: true,
  services: [],
};

const renderHeader = (org: OrganizationPublic) => render(<OrgHeader org={org} />);

describe("контакты СТО в шапке", () => {
  it("без заполненных контактов — только звонок", () => {
    renderHeader(ORG);
    const links = within(screen.getByRole("navigation", { name: "Контакты" })).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["tel:+77011234567"]);
  });

  it("заполненные контакты — отдельные кнопки со своими ссылками", () => {
    renderHeader({
      ...ORG,
      extra_phone: "+77021112233",
      whatsapp: "77011234567",
      instagram: "nomad.auto",
      website: "https://nomad-auto.kz",
    });
    const nav = within(screen.getByRole("navigation", { name: "Контакты" }));
    expect(nav.getByRole("link", { name: /Позвонить в Nomad Auto/ })).toHaveAttribute("href", "tel:+77011234567");
    expect(nav.getByRole("link", { name: /дополнительный номер/ })).toHaveAttribute("href", "tel:+77021112233");
    const wa = nav.getByRole("link", { name: "Написать в WhatsApp" });
    expect(wa).toHaveAttribute("href", "https://wa.me/77011234567");
    expect(wa).toHaveAttribute("target", "_blank");
    expect(nav.getByRole("link", { name: "Instagram" })).toHaveAttribute("href", "https://www.instagram.com/nomad.auto/");
    expect(nav.getByRole("link", { name: "Сайт" })).toHaveAttribute("href", "https://nomad-auto.kz");
  });

  it("небезопасные или битые значения не превращаются в ссылки", () => {
    const hrefs = contactLinks(
      {
        phone: "+77011234567",
        extra_phone: "<script>",
        whatsapp: "12",
        instagram: 'x" onclick="y',
        website: "javascript:alert(1)",
      },
      "СТО",
    ).map((l) => l.id);
    expect(hrefs).toEqual(["call"]);
  });
});

// ───────────────────────────── история в админке ─────────────────────────────

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// hh — "HH:00"; визит на полчаса
const at = (day: string, hh: string) => ({
  start_time: `${day}T${hh}:00+05:00`,
  end_time: `${day}T${hh.slice(0, 2)}:30:00+05:00`,
});

const hist = (over: Partial<AdminBooking>): AdminBooking => ({
  id: "b",
  status: "completed",
  source: "client_widget",
  ...at(TODAY, "10:00"),
  service: { id: "s1", name: "Замена масла", price: 12000, duration_minutes: 30 },
  work_bay: { id: "bay1", name: "Пост 1" },
  client_name: "Болат",
  client_phone: "+77011234567",
  car_brand_model: "Toyota Camry 70",
  car_plate: null,
  comment: null,
  created_at: `${TODAY}T08:00:00+05:00`,
  ...over,
});

const HISTORY: AdminBooking[] = [
  hist({ id: "h1", status: "completed", client_name: "Асхат", ...at(addDays(TODAY, -3), "10:00") }),
  hist({ id: "h2", status: "completed", client_name: "Данияр", ...at(addDays(TODAY, -3), "09:00") }),
  hist({ id: "h3", status: "cancelled", client_name: "Ерлан", ...at(addDays(TODAY, -1), "15:00") }),
  hist({ id: "h4", status: "rejected", client_name: "Жанар", ...at(addDays(TODAY, -10), "12:00") }),
];

function mockAdmin(history: AdminBooking[] = HISTORY) {
  const urls: URL[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      urls.push(url);
      if (url.pathname.endsWith("/admin/auth/me")) return json(200, { id: "o1", name: "Nomad Auto", slug: "nomad-auto", timezone: TZ });
      if (url.pathname.endsWith("/admin/bookings")) return json(200, url.searchParams.has("status") ? history : []);
      if (url.pathname.endsWith("/work-bays") || url.pathname.endsWith("/services")) return json(200, []);
      return json(404, { detail: "no mock" });
    }),
  );
  return urls;
}

const renderAdmin = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<BookingsPage />} />
          <Route path="history" element={<HistoryPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

describe("история записей в админке", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    setToken("test-token");
  });

  it("запрашивает последние 30 дней только закрытых статусов", async () => {
    const urls = mockAdmin();
    renderAdmin("/admin/history");
    await screen.findByText("Асхат");
    const req = urls.find((u) => u.pathname.endsWith("/admin/bookings"))!;
    expect(req.searchParams.get("from_date")).toBe(addDays(TODAY, -29));
    expect(req.searchParams.get("to_date")).toBe(TODAY);
    expect(req.searchParams.getAll("status").sort()).toEqual(["cancelled", "completed", "rejected"]);
  });

  it("группирует по дням: свежие сверху, внутри дня по времени, со счётчиком", async () => {
    mockAdmin();
    renderAdmin("/admin/history");
    await screen.findByText("Асхат");

    expect(screen.getByTestId("history-count")).toHaveTextContent("4 визита");
    expect(screen.getByText("Завершено: 2 · Отменено: 1 · Отклонено: 1")).toBeInTheDocument();

    const names = screen.getAllByRole("article").map((a) => a.getAttribute("aria-label"));
    expect(names).toEqual(["15:00 Ерлан", "09:00 Данияр", "10:00 Асхат", "12:00 Жанар"]);
    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(3);
  });

  it("фильтр по статусу меняет список и счётчик, «Все» возвращает всё", async () => {
    const user = userEvent.setup();
    mockAdmin();
    renderAdmin("/admin/history");
    await screen.findByText("Асхат");

    await user.click(screen.getByRole("button", { name: "Завершённые" }));
    expect(screen.getByTestId("history-count")).toHaveTextContent("2 визита");
    expect(screen.queryByText("Ерлан")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Завершённые" })).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "Отклонённые" }));
    expect(screen.getByTestId("history-count")).toHaveTextContent("1 визит");
    expect(screen.getByText("Жанар")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Все" }));
    expect(screen.getByTestId("history-count")).toHaveTextContent("4 визита");
  });

  it("пустая история: понятное сообщение и нулевой счётчик", async () => {
    mockAdmin([]);
    renderAdmin("/admin/history");
    expect(await screen.findByText("За последние 30 дней нет подходящих записей")).toBeInTheDocument();
    expect(screen.getByTestId("history-count")).toHaveTextContent("0 визитов");
  });

  it("вкладки переключают «По дням» и «История»; в истории нет кнопок действий", async () => {
    const user = userEvent.setup();
    mockAdmin();
    renderAdmin("/admin");
    const tabs = await screen.findByRole("navigation", { name: "Режим записей" });
    expect(within(tabs).getByRole("link", { name: "По дням" })).toHaveAttribute("aria-current", "page");

    await user.click(within(tabs).getByRole("link", { name: "История" }));
    await screen.findByText("Асхат");
    expect(within(screen.getByRole("navigation", { name: "Режим записей" })).getByRole("link", { name: "История" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.queryByRole("button", { name: "Подтвердить" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Отменить" })).not.toBeInTheDocument();
  });
});
