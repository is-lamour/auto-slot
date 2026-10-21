import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearSlotsCache } from "@/api/public";
import { BookingCard } from "@/components/admin/BookingCard";
import { Success } from "@/components/booking/Success";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import { addDays, todayInTz } from "@/lib/dates";
import Landing from "@/pages/Landing";
import BookingPage from "@/pages/client/BookingPage";
import type { AdminBooking, BookingCreated, OrganizationPublic } from "@/types";
import { rangeBody } from "./slotsRange";
import { agree } from "./consent";

/* Закрытый виджет без Telegram, ошибки загрузки слотов, суточный лимит, ErrorBoundary, цена из снимка записи. */

const TZ = "Asia/Almaty";
const TOMORROW = addDays(todayInTz(TZ), 1);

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

const BOOKED: BookingCreated = {
  manage_token: "tok_test_123",
  car_brand_model: "Toyota Camry 70, 2021",
  car_plate: null,
  id: "b1",
  status: "confirmed",
  start_time: `${TOMORROW}T09:30:00+05:00`,
  end_time: `${TOMORROW}T10:00:00+05:00`,
  service_name: "Замена масла и фильтров",
  service_price: 12000,
  organization_name: "Nomad Auto",
  organization_address: ORG.address,
  organization_phone: ORG.phone,
};

type Reply = { status?: number; body: unknown; headers?: Record<string, string> };

const json = ({ status = 200, body, headers = {} }: Reply) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const slotsOk = (url: URL): Reply => ({ body: rangeBody(url, (date) => (date === TOMORROW ? ["09:30"] : [])) });

function mockApi(routes: { org?: () => Reply; slots?: (url: URL) => Reply; book?: () => Reply } = {}) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      calls.push(url.pathname);
      if (url.pathname.endsWith("/slots/range")) return json((routes.slots ?? slotsOk)(url));
      if (url.pathname.endsWith("/book")) return json(routes.book?.() ?? { status: 201, body: BOOKED });
      return json(routes.org?.() ?? { body: ORG });
    }),
  );
  return calls;
}

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={["/b/test-sto"]}>
      <Routes>
        <Route path="/b/:slug" element={<BookingPage />} />
      </Routes>
    </MemoryRouter>,
  );

async function submitBooking(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /Замена масла/ }));
  await user.click(await screen.findByRole("button", { name: "09:30" }));
  await user.click(screen.getByRole("button", { name: "Далее" }));
  await user.type(await screen.findByLabelText("Как к вам обращаться"), "Болат");
  await user.type(screen.getByLabelText("Телефон"), "7011234567");
  await user.type(screen.getByLabelText("Автомобиль"), "Toyota Camry");
  await agree(user);
  await user.click(screen.getByRole("button", { name: "Записаться" }));
}

beforeEach(() => {
  clearSlotsCache();
  vi.unstubAllGlobals();
});

describe("виджет без привязанного Telegram", () => {
  it("вместо шагов записи — плашка и звонок на основной номер", async () => {
    mockApi({ org: () => ({ body: { ...ORG, online_booking: false } }) });
    renderPage();

    expect(await screen.findByText("Онлайн-запись временно недоступна, свяжитесь по телефону.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Позвонить \+7 701 123 45 67/ })).toHaveAttribute("href", "tel:+77011234567");
    expect(screen.queryByRole("button", { name: /Замена масла/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Выберите услугу" })).not.toBeInTheDocument();
  });

  it("online_booking: true и старый ответ без поля оставляют запись открытой", async () => {
    mockApi({ org: () => ({ body: { ...ORG, online_booking: true } }) });
    renderPage();
    expect(await screen.findByRole("button", { name: /Замена масла/ })).toBeInTheDocument();
    expect(screen.queryByText(/Онлайн-запись временно недоступна/)).not.toBeInTheDocument();
  });

  it("запись закрыли, пока клиент заполнял форму: 409 от /book показывает ту же плашку", async () => {
    const user = userEvent.setup();
    let closed = false;
    mockApi({
      org: () => ({ body: { ...ORG, online_booking: !closed } }),
      book: () => {
        closed = true;
        return { status: 409, body: { detail: "Онлайн-запись временно недоступна", code: "online_booking_unavailable" } };
      },
    });
    renderPage();
    await submitBooking(user);
    expect(await screen.findByText("Онлайн-запись временно недоступна, свяжитесь по телефону.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Позвонить \+7 701/ })).toHaveAttribute("href", "tel:+77011234567");
  });
});

describe("слоты не загрузились", () => {
  it("сеть/сервер: вместо вечного скелетона — ошибка, «Повторить» загружает время", async () => {
    const user = userEvent.setup();
    let fail = true;
    mockApi({ slots: (url) => (fail ? { status: 500, body: { detail: "Сервер недоступен" } } : slotsOk(url)) });
    renderPage();
    await user.click(await screen.findByRole("button", { name: /Замена масла/ }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Не удалось загрузить свободное время. Сервер недоступен");
    expect(screen.queryByLabelText("Загружаем время")).not.toBeInTheDocument();

    fail = false;
    await user.click(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByRole("button", { name: "09:30" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("429 на слотах объясняет, что нужно подождать", async () => {
    const user = userEvent.setup();
    mockApi({ slots: () => ({ status: 429, body: { detail: "x", code: "rate_limited" }, headers: { "retry-after": "30" } }) });
    renderPage();
    await user.click(await screen.findByRole("button", { name: /Замена масла/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Слишком много запросов. Подождите минуту.");
  });

  it("неделя ленты дат — один запрос, «Позже» — ещё один", async () => {
    const user = userEvent.setup();
    const calls = mockApi();
    renderPage();
    await user.click(await screen.findByRole("button", { name: /Замена масла/ }));
    expect(await screen.findByRole("button", { name: "09:30" })).toBeInTheDocument();
    const rangeCalls = () => calls.filter((p) => p.endsWith("/slots/range")).length;
    expect(rangeCalls()).toBe(1);

    await user.click(screen.getByRole("button", { name: "Позже" }));
    await waitFor(() => expect(rangeCalls()).toBe(2));
  });
});

describe("поле-ловушка от ботов", () => {
  const mockWithBodies = (book?: () => Reply) => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), "http://localhost");
        if (url.pathname.endsWith("/slots/range")) return json(slotsOk(url));
        if (url.pathname.endsWith("/book")) {
          bodies.push(JSON.parse(String(init?.body)));
          return json(book?.() ?? { status: 201, body: BOOKED });
        }
        return json({ body: ORG });
      }),
    );
    return bodies;
  };

  it("скрыто от человека и от клавиатуры, в запрос обычного клиента не попадает", async () => {
    const user = userEvent.setup();
    const bodies = mockWithBodies();
    renderPage();
    await submitBooking(user);
    expect(await screen.findByText("Вы записаны")).toBeInTheDocument();

    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toHaveProperty("user_note");
  });

  it("разметка: aria-hidden, вне экрана, без таб-стопа и автозаполнения", async () => {
    const user = userEvent.setup();
    mockWithBodies();
    renderPage();
    await user.click(await screen.findByRole("button", { name: /Замена масла/ }));
    await user.click(await screen.findByRole("button", { name: "09:30" }));
    await user.click(screen.getByRole("button", { name: "Далее" }));
    await screen.findByLabelText("Как к вам обращаться");

    const trap = document.querySelector<HTMLInputElement>('input[name="user_note"]')!;
    expect(trap).not.toBeNull();
    expect(trap).toHaveAttribute("tabindex", "-1");
    expect(trap).toHaveAttribute("autocomplete", "off");
    expect(trap.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(screen.queryByRole("textbox", { name: /Не заполняйте/ })).not.toBeInTheDocument(); // для скринридера поля нет
  });

  it("бот заполнил поле: значение уходит на backend, отказ показывается как обычная ошибка", async () => {
    const user = userEvent.setup();
    const bodies = mockWithBodies(() => ({
      status: 422,
      body: { detail: "Не удалось отправить запись. Позвоните в СТО", code: "invalid_request" },
    }));
    renderPage();
    await user.click(await screen.findByRole("button", { name: /Замена масла/ }));
    await user.click(await screen.findByRole("button", { name: "09:30" }));
    await user.click(screen.getByRole("button", { name: "Далее" }));
    await user.type(await screen.findByLabelText("Как к вам обращаться"), "Болат");
    await user.type(screen.getByLabelText("Телефон"), "7011234567");
    await user.type(screen.getByLabelText("Автомобиль"), "Toyota Camry");
    fireEvent.change(document.querySelector('input[name="user_note"]')!, { target: { value: "http://spam.example" } });
    await agree(user);
    await user.click(screen.getByRole("button", { name: "Записаться" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Не удалось отправить запись. Позвоните в СТО");
    expect(bodies[0]).toMatchObject({ user_note: "http://spam.example" });
  });
});

describe("ErrorBoundary", () => {
  it("исключение при рендере показывает экран с «Обновить страницу», а не пустую страницу", () => {
    const Broken = () => {
      throw new Error("boom");
    };
    const silence = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    );
    silence.mockRestore();
    expect(screen.getByRole("alert")).toHaveTextContent("Что-то пошло не так");
    expect(screen.getByRole("button", { name: "Обновить страницу" })).toBeInTheDocument();
  });

  it("без ошибки просто рисует содержимое", () => {
    render(
      <ErrorBoundary>
        <p>всё хорошо</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText("всё хорошо")).toBeInTheDocument();
  });
});

describe("цена и валюта из снимка записи", () => {
  it("талон показывает валюту записи, а не текущую валюту СТО", () => {
    render(
      <MemoryRouter>
        <Success booking={{ ...BOOKED, currency: "KZT" }} timezone={TZ} currency="USD" onAgain={() => {}} />
      </MemoryRouter>,
    );
    expect(screen.getByText(/12\s000 ₸/)).toBeInTheDocument();
  });

  it("талон без поля currency (старый ответ) берёт валюту СТО", () => {
    render(
      <MemoryRouter>
        <Success booking={BOOKED} timezone={TZ} currency="USD" onAgain={() => {}} />
      </MemoryRouter>,
    );
    expect(screen.getByText(/12\s000 \$/)).toBeInTheDocument();
  });

  it("карточка мастера показывает валюту записи", () => {
    const booking: AdminBooking = {
      id: "b1",
      status: "completed",
      source: "client_widget",
      start_time: `${TOMORROW}T09:30:00+05:00`,
      end_time: `${TOMORROW}T10:00:00+05:00`,
      service: { id: "s1", name: "Замена масла", price: 12000, duration_minutes: 30 },
      currency: "KZT",
      work_bay: { id: "w1", name: "Пост 1" },
      client_name: "Болат",
      client_phone: "+77011234567",
      car_brand_model: "Toyota Camry",
      car_plate: null,
      comment: null,
      created_at: `${TOMORROW}T08:00:00+05:00`,
    };
    render(<BookingCard booking={booking} timezone={TZ} currency="RUB" busy={false} onStatus={() => {}} />);
    expect(screen.getByText(/Замена масла, 12\s000 ₸/)).toBeInTheDocument();
  });

  it("запись мастера без телефона и авто: строк телефона и авто нет, «null» не печатается", () => {
    const booking: AdminBooking = {
      id: "b2",
      status: "confirmed",
      source: "manual_admin",
      start_time: `${TOMORROW}T09:30:00+05:00`,
      end_time: `${TOMORROW}T10:00:00+05:00`,
      service: { id: "s1", name: "Замена масла", price: 12000, duration_minutes: 30 },
      currency: "KZT",
      work_bay: { id: "w1", name: "Пост 1" },
      client_name: "Клиент с улицы",
      client_phone: null,
      car_brand_model: null,
      car_plate: null,
      comment: null,
      created_at: `${TOMORROW}T08:00:00+05:00`,
    };
    const { container } = render(<BookingCard booking={booking} timezone={TZ} busy={false} onStatus={() => {}} />);
    expect(screen.getByText("Клиент с улицы")).toBeInTheDocument();
    expect(container.querySelector('a[href^="tel:"]')).toBeNull();
    expect(container.textContent).not.toContain("null");
  });
});

describe("главная страница", () => {
  it("ссылки ведут только на разрешённые адреса: главная, демо-СТО, вход, документы, WhatsApp и Telegram", () => {
    render(
      <MemoryRouter>
        <Landing />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Онлайн-запись для автосервисов");
    const allowed = /^(\/$|\/b\/test-sto|\/admin\/login|\/(offer|privacy|consent)$|https:\/\/wa\.me\/77076501190\?text=|https:\/\/t\.me\/is_bss$|#)/;
    for (const a of screen.getAllByRole("link")) {
      expect(a.getAttribute("href")).toMatch(allowed);
    }
  });
});
