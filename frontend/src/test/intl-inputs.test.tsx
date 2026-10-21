import { render, screen } from "@testing-library/react";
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
  services: [{ id: "s1", name: "Замена масла и фильтров", description: null, price: 12000, duration_minutes: 30 }],
};

const booked = (plate: string | null): BookingCreated => ({
  manage_token: "tok",
  car_brand_model: "Toyota Camry 70, 2021",
  car_plate: plate,
  id: "b1",
  status: "pending",
  start_time: `${TOMORROW}T09:30:00+05:00`,
  end_time: `${TOMORROW}T10:00:00+05:00`,
  service_name: "Замена масла и фильтров",
  service_price: 12000,
  organization_name: "Nomad Auto",
  organization_address: ORG.address,
  organization_phone: ORG.phone,
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

type Call = { method: string; url: URL; body?: any };

function mockApi(plateInResponse: string | null = null): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      calls.push({ method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.pathname.endsWith("/slots/range")) return json(200, rangeBody(url, (date) => (date === TOMORROW ? ["09:30"] : [])));
      if (url.pathname.endsWith("/book")) return json(201, booked(plateInResponse));
      return json(200, ORG);
    }),
  );
  return calls;
}

type User = ReturnType<typeof userEvent.setup>;

async function toDetails(u: User) {
  render(
    <MemoryRouter initialEntries={["/b/test-sto"]}>
      <Routes>
        <Route path="/b/:slug" element={<BookingPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await u.click(await screen.findByRole("button", { name: /Замена масла/ }));
  await u.click(await screen.findByRole("button", { name: "09:30" }));
  await u.click(screen.getByRole("button", { name: "Далее" }));
  await screen.findByRole("heading", { name: "Ваши данные" });
  await u.type(screen.getByLabelText("Как к вам обращаться"), "Болат");
  await u.type(screen.getByLabelText("Автомобиль"), "Toyota Camry 70, 2021");
}

const posted = (calls: Call[]) => calls.find((c) => c.method === "POST")!.body;

beforeEach(() => {
  clearSlotsCache();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("телефон: выбор страны", () => {
  it("по умолчанию Казахстан / Россия +7 с прежней маской", async () => {
    const u = userEvent.setup();
    mockApi();
    await toDetails(u);
    expect(screen.getByLabelText("Код страны")).toHaveValue("kz");
    await u.type(screen.getByLabelText("Телефон"), "7011234567");
    expect(screen.getByLabelText("Телефон")).toHaveValue("701 123 45 67");
  });

  it("Кыргызстан +996", async () => {
    const u = userEvent.setup();
    const calls = mockApi();
    await toDetails(u);
    await u.selectOptions(screen.getByLabelText("Код страны"), "kg");
    await u.type(screen.getByLabelText("Телефон"), "555123456");
    expect(screen.getByLabelText("Телефон")).toHaveValue("555 123 456");
    await agree(u);
    await u.click(screen.getByRole("button", { name: "Записаться" }));
    await screen.findByRole("heading", { name: "Заявка отправлена" });
    expect(posted(calls).client_phone).toBe("+996555123456");
  });

  it("Узбекистан +998", async () => {
    const u = userEvent.setup();
    const calls = mockApi();
    await toDetails(u);
    await u.selectOptions(screen.getByLabelText("Код страны"), "uz");
    await u.type(screen.getByLabelText("Телефон"), "901234567");
    expect(screen.getByLabelText("Телефон")).toHaveValue("90 123 45 67");
    await agree(u);
    await u.click(screen.getByRole("button", { name: "Записаться" }));
    await screen.findByRole("heading", { name: "Заявка отправлена" });
    expect(posted(calls).client_phone).toBe("+998901234567");
  });

  it("другая страна: полный номер с кодом", async () => {
    const u = userEvent.setup();
    const calls = mockApi();
    await toDetails(u);
    await u.selectOptions(screen.getByLabelText("Код страны"), "other");
    await u.type(screen.getByLabelText("Телефон"), "12025550100");
    await agree(u);
    await u.click(screen.getByRole("button", { name: "Записаться" }));
    await screen.findByRole("heading", { name: "Заявка отправлена" });
    expect(posted(calls).client_phone).toBe("+12025550100");
  });

  it("вставка «+996 …» в поле по умолчанию сама переключает страну", async () => {
    const u = userEvent.setup();
    mockApi();
    await toDetails(u);
    await u.click(screen.getByLabelText("Телефон"));
    await u.paste("+996 555 123 456");
    expect(screen.getByLabelText("Код страны")).toHaveValue("kg");
    expect(screen.getByLabelText("Телефон")).toHaveValue("555 123 456");
  });

  it("неполный номер выбранной страны не отправляется и объясняет, сколько цифр нужно", async () => {
    const u = userEvent.setup();
    const calls = mockApi();
    await toDetails(u);
    await u.selectOptions(screen.getByLabelText("Код страны"), "kg");
    await u.type(screen.getByLabelText("Телефон"), "5551234");
    await agree(u);
    await u.click(screen.getByRole("button", { name: "Записаться" }));
    expect(screen.getByText("Введите 9 цифр номера, например 555 123 456")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("смена страны оставляет введённые цифры в пределах длины новой страны", async () => {
    const u = userEvent.setup();
    mockApi();
    await toDetails(u);
    await u.type(screen.getByLabelText("Телефон"), "7011234567");
    await u.selectOptions(screen.getByLabelText("Код страны"), "kg");
    expect(screen.getByLabelText("Телефон")).toHaveValue("701 123 456");
  });
});

describe("госномер: иностранный / нестандартный", () => {
  it("по умолчанию табличка РК с маской", async () => {
    const u = userEvent.setup();
    mockApi();
    await toDetails(u);
    await u.type(screen.getByLabelText("Госномер"), "123abc02");
    expect(screen.getByLabelText("Госномер")).toHaveValue("123 ABC 02");
    expect(screen.getByRole("button", { name: "Иностранный / нестандартный номер" })).toHaveAttribute("aria-pressed", "false");
  });

  it("переключатель даёт свободный ввод, номер уходит как введён", async () => {
    const u = userEvent.setup();
    const calls = mockApi("AB1234-CD");
    await toDetails(u);
    await u.type(screen.getByLabelText("Телефон"), "7011234567");
    await u.click(screen.getByRole("button", { name: "Иностранный / нестандартный номер" }));
    expect(screen.queryByText("KZ")).not.toBeInTheDocument(); // табличка РК скрыта

    await u.type(screen.getByLabelText("Госномер"), "ab 1234-cd");
    expect(screen.getByLabelText("Госномер")).toHaveValue("AB 1234-CD");
    await agree(u);
    await u.click(screen.getByRole("button", { name: "Записаться" }));
    await screen.findByRole("heading", { name: "Заявка отправлена" });

    expect(posted(calls).car_plate).toBe("AB 1234-CD");
    // на талоне иностранный номер показан целиком и без синей полосы KZ
    expect(screen.getByText("AB1234-CD")).toBeInTheDocument();
    expect(screen.queryByText("KZ")).not.toBeInTheDocument();
  });

  it("возврат к номеру РК возвращает маску", async () => {
    const u = userEvent.setup();
    mockApi();
    await toDetails(u);
    await u.click(screen.getByRole("button", { name: "Иностранный / нестандартный номер" }));
    await u.type(screen.getByLabelText("Госномер"), "123abc02");
    await u.click(screen.getByRole("button", { name: "Номер РК (по маске)" }));
    expect(screen.getByLabelText("Госномер")).toHaveValue("123 ABC 02");
  });

  it("номер РК на талоне по-прежнему с полосой KZ", async () => {
    const u = userEvent.setup();
    mockApi("123ABC02");
    await toDetails(u);
    await u.type(screen.getByLabelText("Телефон"), "7011234567");
    await agree(u);
    await u.click(screen.getByRole("button", { name: "Записаться" }));
    await screen.findByRole("heading", { name: "Заявка отправлена" });
    expect(screen.getByText("KZ")).toBeInTheDocument();
  });
});
