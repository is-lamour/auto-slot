import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearSlotsCache } from "@/api/public";
import { DayNav } from "@/components/admin/DayNav";
import { addDays, todayInTz } from "@/lib/dates";
import BookingPage from "@/pages/client/BookingPage";
import TicketPage from "@/pages/client/TicketPage";
import type { BookingPublic, OrganizationPublic } from "@/types";

/* ── DayNav: выбор даты ──────────────────────────────────────────────────────
   Баг: календарь был невидимым <input type="date"> поверх подписи. Chrome/Edge на десктопе открывают его,
   только если попасть в иконку внутри input, поэтому клик по «Выбрать дату» ничего не делал. */

describe("DayNav: выбор даты", () => {
  const TODAY = "2026-10-08";
  const mount = (onChange = vi.fn(), date = TODAY) => {
    render(<DayNav date={date} today={TODAY} onChange={onChange} />);
    return {
      onChange,
      input: screen.getByLabelText("Выбрать дату") as HTMLInputElement,
      button: screen.getByRole("button", { name: "Выбрать дату" }),
    };
  };

  afterEach(() => {
    delete (HTMLInputElement.prototype as { showPicker?: () => void }).showPicker;
  });

  it("кнопка «Выбрать дату» вызывает showPicker() у поля даты", async () => {
    const showPicker = vi.fn();
    HTMLInputElement.prototype.showPicker = showPicker;
    const { button, input } = mount();
    await userEvent.setup().click(button);
    expect(showPicker).toHaveBeenCalledTimes(1);
    expect(showPicker.mock.instances[0]).toBe(input);
  });

  it("без showPicker (старый WebView) или при отказе браузера открывает поле штатным кликом", async () => {
    const { button, input } = mount();
    const click = vi.spyOn(input, "click");
    await userEvent.setup().click(button); // в jsdom showPicker нет
    expect(click).toHaveBeenCalledTimes(1);

    HTMLInputElement.prototype.showPicker = () => {
      throw new DOMException("not allowed", "NotAllowedError");
    };
    await userEvent.setup().click(button);
    expect(click).toHaveBeenCalledTimes(2);
  });

  it("выбранная дата уходит в onChange; пустое значение игнорируется", () => {
    const { input, onChange } = mount();
    fireEvent.change(input, { target: { value: "2026-11-02" } });
    expect(onChange).toHaveBeenCalledExactlyOnceWith("2026-11-02");
    fireEvent.change(input, { target: { value: "" } });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("само поле не перехватывает клики (кликает кнопка), а стрелки и чипы работают как раньше", async () => {
    const u = userEvent.setup();
    const { onChange, input } = mount();
    expect(input).toHaveClass("pointer-events-none");
    expect(input).toHaveAttribute("tabindex", "-1");
    await u.click(screen.getByRole("button", { name: "Завтра" }));
    await u.click(screen.getByRole("button", { name: "Следующий день" }));
    expect(onChange.mock.calls).toEqual([["2026-10-09"], ["2026-10-09"]]);
  });
});

/* ── Валюта в виджете и талоне ──────────────────────────────────────────────── */

const TZ = "Asia/Tbilisi";
const TOMORROW = addDays(todayInTz(TZ), 1);

const ORG: OrganizationPublic = {
  name: "Тбилиси Авто",
  slug: "tbilisi-avto",
  phone: "+995555123456",
  address: "Тбилиси, ул. Руставели, 1",
  city: "Тбилиси",
  timezone: TZ,
  currency: "GEL",
  auto_confirm: true,
  services: [{ id: "s1", name: "Замена масла", description: null, price: 80, duration_minutes: 30 }],
};

const TICKET: BookingPublic = {
  id: "b1",
  status: "confirmed",
  start_time: `${TOMORROW}T10:00:00+04:00`,
  end_time: `${TOMORROW}T10:30:00+04:00`,
  service_name: "Замена масла",
  service_price: 80,
  organization_name: ORG.name,
  organization_address: ORG.address,
  organization_phone: ORG.phone,
  car_brand_model: "Toyota Camry",
  car_plate: null,
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function mockApi(org: OrganizationPublic = ORG) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.endsWith("/slots")) {
        const date = url.searchParams.get("date");
        return json(200, { date, service_id: "s1", timezone: TZ, slots: date === TOMORROW ? ["10:00"] : [] });
      }
      if (url.pathname.includes("/bookings/")) return json(200, TICKET);
      return json(200, org);
    }),
  );
}

const renderApp = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/b/:slug" element={<BookingPage />} />
        <Route path="/b/:slug/t/:token" element={<TicketPage />} />
      </Routes>
    </MemoryRouter>,
  );

describe("цены с валютой СТО", () => {
  beforeEach(() => {
    clearSlotsCache();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("виджет: карточка услуги, нижняя панель и шаг «Ваши данные» показывают лари", async () => {
    const u = userEvent.setup();
    mockApi();
    renderApp("/b/tbilisi-avto");
    const row = await screen.findByRole("button", { name: /Замена масла/ });
    expect(row.textContent).toContain("80 ₾");
    expect(row.textContent).not.toContain("₸");

    await u.click(row);
    await u.click(await screen.findByRole("button", { name: "10:00" }));
    await u.click(screen.getByRole("button", { name: "Далее" }));
    await screen.findByRole("heading", { name: "Ваши данные" });
    expect(document.body.textContent?.match(/80 ₾/g)).toHaveLength(2); // сводка и «К оплате на месте»
    expect(document.body.textContent).not.toContain("₸");
  });

  it("талон: «Стоимость» в валюте СТО", async () => {
    mockApi();
    renderApp("/b/tbilisi-avto/t/secret-token");
    expect(await screen.findByText("Стоимость")).toBeInTheDocument();
    expect(screen.getByText("Стоимость").nextElementSibling?.textContent).toBe("80 ₾");
  });

  it("старый ответ API без валюты показывает тенге", async () => {
    const u = userEvent.setup();
    const { currency: _currency, ...legacy } = ORG;
    mockApi(legacy);
    renderApp("/b/tbilisi-avto");
    const row = await screen.findByRole("button", { name: /Замена масла/ });
    expect(row.textContent).toContain("80 ₸");
    await u.click(row);
  });
});
