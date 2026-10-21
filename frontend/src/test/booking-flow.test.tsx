import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearSlotsCache } from "@/api/public";
import { addDays, todayInTz } from "@/lib/dates";
import BookingPage from "@/pages/client/BookingPage";
import type { BookingCreated, OrganizationPublic } from "@/types";
import { rangeBody } from "./slotsRange";
import { agree } from "./consent";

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
  services: [
    { id: "s1", name: "Замена масла и фильтров", description: "Масло и фильтры", price: 12000, duration_minutes: 30 },
    { id: "s2", name: "Переобувка R16–R17", description: null, price: 14000, duration_minutes: 60 },
  ],
};

const BOOKED: BookingCreated = {
  manage_token: "tok_test_123",
  car_brand_model: "Toyota Camry 70, 2021",
  car_plate: "123ABC02",
  id: "b1",
  status: "pending",
  start_time: `${TOMORROW}T09:30:00+05:00`,
  end_time: `${TOMORROW}T10:00:00+05:00`,
  service_name: "Замена масла и фильтров",
  service_price: 12000,
  organization_name: "Nomad Auto",
  organization_address: ORG.address,
  organization_phone: ORG.phone,
};

type Handler = (url: URL, init?: RequestInit) => { status?: number; body: unknown; headers?: Record<string, string> };

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

function mockApi(overrides: { org?: Handler; book?: Handler } = {}) {
  const calls: { method: string; url: URL; body?: any }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = init?.method ?? "GET";
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });

    const respond = (h: Handler) => {
      const r = h(url, init);
      return json(r.status ?? 200, r.body, r.headers);
    };

    if (url.pathname.endsWith("/slots/range")) {
      // свободное время есть только завтра — проверяем автовыбор ближайшего дня
      return json(200, rangeBody(url, (date) => (date === TOMORROW ? ["09:00", "09:30", "14:00", "18:00"] : [])));
    }
    if (url.pathname.endsWith("/book")) return respond(overrides.book ?? (() => ({ status: 201, body: BOOKED })));
    return respond(overrides.org ?? (() => ({ body: ORG })));
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

const renderPage = (search = "") =>
  render(
    <MemoryRouter initialEntries={[`/b/test-sto${search}`]}>
      <Routes>
        <Route path="/b/:slug" element={<BookingPage />} />
      </Routes>
    </MemoryRouter>,
  );

async function toDetails(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /Замена масла/ })); // сразу переходит к выбору времени
  await user.click(await screen.findByRole("button", { name: "09:30" }));
  await user.click(screen.getByRole("button", { name: "Далее" }));
  await screen.findByRole("heading", { name: "Ваши данные" });
}

async function fillValid(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Как к вам обращаться"), "Болат");
  await user.type(screen.getByLabelText("Телефон"), "8 701 123 45 67");
  await user.type(screen.getByLabelText("Автомобиль"), "Toyota Camry 70, 2021");
}

beforeEach(() => {
  clearSlotsCache();
  vi.unstubAllGlobals();
});

describe("страница записи", () => {
  it("показывает СТО и услуги с ценой и длительностью", async () => {
    mockApi();
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Nomad Auto" })).toBeInTheDocument();
    expect(screen.getByText("Алматы, ул. Розыбакиева, 1")).toBeInTheDocument();
    const row = screen.getByRole("button", { name: /Замена масла/ });
    expect(row.textContent).toContain("12\u00A0000\u00A0₸");
    expect(row.textContent).toContain("30\u00A0мин");
    expect(screen.getByRole("link", { name: /Позвонить в Nomad Auto/ })).toHaveAttribute("href", "tel:+77011234567");
    expect(screen.queryByRole("button", { name: "Далее" })).not.toBeInTheDocument(); // пока ничего не выбрано
  });

  it("полный сценарий: услуга → время (автовыбор дня) → данные → подтверждение", async () => {
    const user = userEvent.setup();
    const { calls } = mockApi();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /Замена масла/ })); // автопереход на шаг времени

    // ближайший день со свободным временем выбран сам; «завтра» — первый с слотами
    const tomorrowBtn = await screen.findByRole("button", { pressed: true, name: /./ });
    expect(tomorrowBtn).toHaveAttribute("aria-label", expect.stringMatching(/\d/));
    expect(await screen.findByRole("button", { name: "14:00" })).toBeInTheDocument();
    expect(screen.getByText("Утро")).toBeInTheDocument();
    expect(screen.getByText("Вечер")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Далее" })).toBeDisabled(); // время ещё не выбрано

    await user.click(screen.getByRole("button", { name: "09:30" }));
    await user.click(screen.getByRole("button", { name: "Далее" }));
    await screen.findByRole("heading", { name: "Ваши данные" });

    await fillValid(user);
    await user.click(screen.getByLabelText("Госномер")); // фокус на табличке
    await user.keyboard("123abc02");
    expect(screen.getByLabelText("Госномер")).toHaveValue("123 ABC 02");
    await agree(user);
    await user.click(screen.getByRole("button", { name: "Записаться" }));

    expect(await screen.findByRole("heading", { name: "Заявка отправлена" })).toBeInTheDocument();
    expect(screen.getByText("09:30 – 10:00")).toBeInTheDocument();
    expect(screen.getByText("Toyota Camry 70, 2021")).toBeInTheDocument();

    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({
      service_id: "s1",
      date: TOMORROW,
      time: "09:30",
      client_name: "Болат",
      client_phone: "+77011234567",
      car_brand_model: "Toyota Camry 70, 2021",
      car_plate: "123ABC02",
      comment: null,
    });
    expect(JSON.parse(localStorage.getItem("autoslot:client")!)).toMatchObject({ name: "Болат", phone: "7011234567" });
  });

  it("не отправляет пустую форму и ведёт к первой ошибке", async () => {
    const user = userEvent.setup();
    const { calls } = mockApi();
    renderPage();
    await toDetails(user);

    await user.click(screen.getByRole("button", { name: "Записаться" }));
    expect(screen.getByText("Отметьте согласие, чтобы записаться")).toBeInTheDocument();
    expect(screen.getByText(/Введите имя/)).toBeInTheDocument();
    expect(screen.getByText(/Введите 10 цифр/)).toBeInTheDocument();
    expect(screen.getByText(/Укажите марку/)).toBeInTheDocument();
    expect(screen.getByLabelText("Как к вам обращаться")).toHaveFocus();
    expect(calls.some((c) => c.method === "POST")).toBe(false);

    await user.type(screen.getByLabelText("Как к вам обращаться"), "Бо");
    expect(screen.queryByText(/Введите имя/)).not.toBeInTheDocument(); // ошибка уходит, когда начали исправлять
  });

  it("слот заняли: возвращает к выбору времени с пояснением", async () => {
    const user = userEvent.setup();
    mockApi({ book: () => ({ status: 409, body: { detail: "Это время только что заняли.", code: "slot_unavailable" } }) });
    renderPage();
    await toDetails(user);
    await fillValid(user);
    await agree(user);
    await user.click(screen.getByRole("button", { name: "Записаться" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Это время только что заняли");
    expect(await screen.findByRole("button", { name: "09:30" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Далее" })).toBeDisabled(); // время сброшено — нужно выбрать другое
  });

  it("ошибка валидации с сервера подсвечивает поле", async () => {
    const user = userEvent.setup();
    mockApi({
      book: () => ({
        status: 422,
        body: { detail: [{ loc: ["body", "client_phone"], msg: "Value error, Некорректный номер телефона", type: "value_error" }] },
      }),
    });
    renderPage();
    await toDetails(user);
    await fillValid(user);
    await agree(user);
    await user.click(screen.getByRole("button", { name: "Записаться" }));
    expect(await screen.findByText("Некорректный номер телефона")).toBeInTheDocument();
  });

  it("лимит запросов (429) объясняет, что делать", async () => {
    const user = userEvent.setup();
    mockApi({ book: () => ({ status: 429, body: { detail: "x" }, headers: { "retry-after": "30" } }) });
    renderPage();
    await toDetails(user);
    await fillValid(user);
    await agree(user);
    await user.click(screen.getByRole("button", { name: "Записаться" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Подождите минуту");
  });

  it("«Назад» возвращает на предыдущий шаг, выбор сохраняется", async () => {
    const user = userEvent.setup();
    mockApi();
    renderPage();
    await toDetails(user);
    await user.click(screen.getByRole("button", { name: "Назад" }));
    expect(await screen.findByRole("button", { name: "09:30" })).toHaveAttribute("aria-pressed", "true");
  });

  it("при возврате к услугам выбор сохранён, а «Далее» ведёт дальше", async () => {
    const user = userEvent.setup();
    mockApi();
    renderPage();
    await user.click(await screen.findByRole("button", { name: /Переобувка/ }));
    await screen.findByRole("button", { name: "14:00" });
    await user.click(screen.getByRole("button", { name: "Назад" }));
    expect(await screen.findByRole("button", { name: /Переобувка/ })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Далее" }));
    expect(await screen.findByRole("button", { name: "14:00" })).toBeInTheDocument();
  });

  it("данные вернувшегося клиента подставляются из устройства", async () => {
    localStorage.setItem("autoslot:client", JSON.stringify({ name: "Айгерим", phone: "7771234567", car: "Kia Rio", plate: "777AAA01" }));
    const user = userEvent.setup();
    mockApi();
    renderPage();
    await toDetails(user);
    expect(screen.getByLabelText("Как к вам обращаться")).toHaveValue("Айгерим");
    expect(screen.getByLabelText("Телефон")).toHaveValue("777 123 45 67");
    expect(screen.getByLabelText("Госномер")).toHaveValue("777 AAA 01");
  });

  it("неизвестное СТО — понятное сообщение", async () => {
    mockApi({ org: () => ({ status: 404, body: { detail: "СТО не найдено", code: "not_found" } }) });
    renderPage();
    expect(await screen.findByRole("heading", { name: "Такого СТО нет" })).toBeInTheDocument();
  });

  it("сбой сети: можно повторить и страница загрузится", async () => {
    const user = userEvent.setup();
    const { fetchMock } = mockApi();
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Нет связи с сервером");
    await user.click(screen.getByRole("button", { name: /Повторить/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Nomad Auto" })).toBeInTheDocument();
  });

  it("тема: ?brand= окрашивает страницу, непонятное значение игнорируется", async () => {
    mockApi();
    const { container, unmount } = renderPage("?brand=2563eb&radius=round");
    await screen.findByRole("heading", { level: 1 });
    const root = container.firstElementChild as HTMLElement;
    expect(root.style.getPropertyValue("--brand")).not.toBe("");
    expect(root.style.getPropertyValue("--brand-foreground")).toBe("0 0% 100%");
    expect(root.style.getPropertyValue("--radius")).toBe("1.25rem");
    unmount();

    const second = renderPage("?brand=javascript");
    await screen.findByRole("heading", { level: 1 });
    expect((second.container.firstElementChild as HTMLElement).style.getPropertyValue("--brand")).toBe("");
  });

  it("тема сохраняется при переходе между шагами (регрессия: ?brand= терялся после первого шага)", async () => {
    const user = userEvent.setup();
    mockApi();
    const { container } = renderPage("?brand=2563eb&radius=round");
    await user.click(await screen.findByRole("button", { name: /Замена масла/ }));
    await screen.findByRole("button", { name: "09:30" });
    const root = container.firstElementChild as HTMLElement;
    expect(root.style.getPropertyValue("--brand")).not.toBe("");
    expect(root.style.getPropertyValue("--radius")).toBe("1.25rem");
  });

  it("«Записаться ещё» начинает заново", async () => {
    const user = userEvent.setup();
    mockApi();
    renderPage();
    await toDetails(user);
    await fillValid(user);
    await agree(user);
    await user.click(screen.getByRole("button", { name: "Записаться" }));
    await screen.findByRole("heading", { name: "Заявка отправлена" });
    await user.click(screen.getByRole("button", { name: "Записаться ещё" }));
    const list = await within(await screen.findByRole("main")).findByRole("list");
    expect(within(list).getAllByRole("button")).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "Выберите услугу" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Далее" })).not.toBeInTheDocument());
  });
});

describe("согласие на обработку персональных данных", () => {
  it("без галочки запись не уходит; ссылки на согласие и политику открываются в новой вкладке", async () => {
    const user = userEvent.setup();
    const { calls } = mockApi();
    renderPage();
    await toDetails(user);
    await fillValid(user);

    const box = screen.getByRole("checkbox", { name: /обработку персональных данных/ });
    expect(box).not.toBeChecked(); // не отмечена заранее
    const consentLink = screen.getByRole("link", { name: "обработку персональных данных" });
    expect(consentLink).toHaveAttribute("href", "/consent");
    expect(consentLink).toHaveAttribute("target", "_blank");
    expect(screen.getByRole("link", { name: "Политику конфиденциальности" })).toHaveAttribute("href", "/privacy");

    await user.click(screen.getByRole("button", { name: "Записаться" }));
    expect(screen.getByText("Отметьте согласие, чтобы записаться")).toBeInTheDocument();
    expect(box).toHaveFocus();
    expect(calls.some((c) => c.method === "POST")).toBe(false);

    await user.click(box);
    expect(screen.queryByText("Отметьте согласие, чтобы записаться")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Записаться" }));
    expect(await screen.findByRole("heading", { name: "Заявка отправлена" })).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({ consent: true });
  });

  it("галочка не запоминается: следующая запись — снова с отметкой", async () => {
    const user = userEvent.setup();
    mockApi();
    renderPage();
    await toDetails(user);
    await fillValid(user);
    await agree(user);
    await user.click(screen.getByRole("button", { name: "Записаться" }));
    await user.click(await screen.findByRole("button", { name: "Записаться ещё" }));
    await toDetails(user);
    expect(screen.getByRole("checkbox", { name: /обработку персональных данных/ })).not.toBeChecked();
    expect(JSON.parse(localStorage.getItem("autoslot:client")!)).not.toHaveProperty("consent");
  });

  it("сервер отклонил запись без согласия (consent_required) — галочка снимается, рядом пояснение", async () => {
    const user = userEvent.setup();
    mockApi({ book: () => ({ status: 422, body: { code: "consent_required", detail: "Подтвердите согласие на обработку персональных данных" } }) });
    renderPage();
    await toDetails(user);
    await fillValid(user);
    await agree(user);
    await user.click(screen.getByRole("button", { name: "Записаться" }));
    expect(await screen.findByText("Отметьте согласие, чтобы записаться")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /обработку персональных данных/ })).not.toBeChecked();
  });
});
