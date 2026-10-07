import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearSlotsCache } from "@/api/public";
import { AddressLink } from "@/components/booking/AddressLink";
import { OrgHeader } from "@/components/booking/OrgHeader";
import { addDays, todayInTz } from "@/lib/dates";
import { dataUrlBytes, fileToDataUrl, ImageError, isImageSrc } from "@/lib/image";
import { mapLinks, mapQuery } from "@/lib/maps";
import { saveTicket } from "@/lib/tickets";
import BookingPage from "@/pages/client/BookingPage";
import TicketPage from "@/pages/client/TicketPage";
import type { BookingPublic, OrganizationPublic } from "@/types";

const TZ = "Asia/Almaty";
const TOMORROW = addDays(todayInTz(TZ), 1);
const PNG_URL = "data:image/png;base64,iVBORw0KGgo=";
const JPEG_URL = "data:image/jpeg;base64,/9j/4AAQ";

const ORG: OrganizationPublic = {
  name: "Nomad Auto",
  slug: "test-sto",
  phone: "+77011234567",
  address: "ул. Розыбакиева, 1",
  city: "Алматы",
  timezone: TZ,
  auto_confirm: true,
  services: [{ id: "s1", name: "Замена масла", description: null, price: 12000, duration_minutes: 30 }],
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  clearSlotsCache();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("ссылки на карты", () => {
  it("запрос: «адрес, город», город не дублируется", () => {
    expect(mapQuery("ул. Абая, 1", "Алматы")).toBe("ул. Абая, 1, Алматы");
    expect(mapQuery("Алматы, ул. Абая, 1", "Алматы")).toBe("Алматы, ул. Абая, 1");
    expect(mapQuery("  ул. Абая, 1 ", "")).toBe("ул. Абая, 1");
  });

  it("2ГИС, Яндекс Карты и Google Maps с экранированным адресом", () => {
    const links = mapLinks("ул. Абая, 1", "Алматы");
    const q = encodeURIComponent("ул. Абая, 1, Алматы");
    expect(links.map((l) => [l.label, l.href])).toEqual([
      ["2ГИС", `https://2gis.kz/search/${q}`],
      ["Яндекс Карты", `https://yandex.kz/maps/?text=${q}`],
      ["Google Maps", `https://www.google.com/maps/search/?api=1&query=${q}`],
    ]);
  });

  it("адрес — кнопка: открывает меню из трёх пунктов, закрывается по Escape и после выбора", async () => {
    const user = userEvent.setup();
    render(<AddressLink address="ул. Абая, 1" city="Алматы" />);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /ул\. Абая, 1/ }));
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem");
    expect(items.map((a) => a.textContent)).toEqual(["2ГИС", "Яндекс Карты", "Google Maps"]);
    expect(items[0]).toHaveAttribute("href", expect.stringContaining("https://2gis.kz/search/"));
    items.forEach((a) => {
      expect(a).toHaveAttribute("target", "_blank");
      expect(a).toHaveAttribute("rel", expect.stringContaining("noopener"));
    });

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /ул\. Абая, 1/ }));
    await user.click(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument(); // клик мимо закрывает
  });
});

describe("шапка виджета", () => {
  it("без загруженных файлов — стандартные баннер и логотип (буква названия)", () => {
    render(<OrgHeader org={ORG} />);
    expect(screen.getByTestId("default-banner")).toBeInTheDocument();
    expect(screen.getByTestId("default-logo")).toHaveTextContent("N");
  });

  it("загруженные баннер и логотип показываются вместо стандартных", () => {
    const { container } = render(<OrgHeader org={{ ...ORG, theme: { bannerUrl: JPEG_URL, logoUrl: PNG_URL } }} />);
    expect(screen.queryByTestId("default-banner")).not.toBeInTheDocument();
    expect(screen.queryByTestId("default-logo")).not.toBeInTheDocument();
    const srcs = [...container.querySelectorAll("img")].map((i) => i.getAttribute("src"));
    expect(srcs).toEqual([JPEG_URL, PNG_URL]);
  });

  it("адрес в шапке — кликабельный, ведёт в карты", async () => {
    const user = userEvent.setup();
    render(<OrgHeader org={ORG} />);
    await user.click(screen.getByRole("button", { name: /Розыбакиева/ }));
    expect(screen.getByRole("menuitem", { name: "Яндекс Карты" })).toHaveAttribute(
      "href",
      `https://yandex.kz/maps/?text=${encodeURIComponent("ул. Розыбакиева, 1, Алматы")}`,
    );
  });
});

describe("шторка со всеми записями", () => {
  const ticket = (token: string, time: string, service = "Замена масла") => ({
    token,
    start_time: `${TOMORROW}T${time}:00+05:00`,
    end_time: `${TOMORROW}T${time.slice(0, 2)}:59:00+05:00`,
    service_name: service,
  });

  const renderHome = () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, ORG)));
    return render(
      <MemoryRouter initialEntries={["/b/test-sto"]}>
        <Routes>
          <Route path="/b/:slug" element={<BookingPage />} />
          <Route path="/b/:slug/t/:token" element={<h1>страница талона</h1>} />
        </Routes>
      </MemoryRouter>,
    );
  };

  it("одна запись — кнопки «Все записи» нет", async () => {
    saveTicket("test-sto", ticket("t1", "10:00"));
    renderHome();
    expect(await screen.findByRole("link", { name: "Посмотреть талон" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Все записи/ })).not.toBeInTheDocument();
  });

  it("несколько записей: «и ещё N» + шторка со списком, каждая ведёт на свой талон", async () => {
    const user = userEvent.setup();
    saveTicket("test-sto", ticket("t1", "10:00", "Замена масла"));
    saveTicket("test-sto", ticket("t2", "12:00", "Диагностика ходовой"));
    saveTicket("test-sto", ticket("t3", "15:00", "Развал-схождение"));
    renderHome();

    expect(await screen.findByText(/и ещё 2/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Все записи (3)" }));

    const dialog = screen.getByRole("dialog", { name: "Ваши записи" });
    const links = within(dialog).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "/b/test-sto/t/t1",
      "/b/test-sto/t/t2",
      "/b/test-sto/t/t3",
    ]);
    expect(links[1]).toHaveTextContent("Диагностика ходовой");
    expect(links[1]).toHaveTextContent(/завтра, \d+ \S+ в 12:00/); // заглавная буква — только CSS (first-letter)

    await user.click(links[2]);
    expect(await screen.findByRole("heading", { name: "страница талона" })).toBeInTheDocument();
  });

  it("шторка закрывается кнопкой и Escape", async () => {
    const user = userEvent.setup();
    saveTicket("test-sto", ticket("t1", "10:00"));
    saveTicket("test-sto", ticket("t2", "12:00"));
    renderHome();
    await user.click(await screen.findByRole("button", { name: "Все записи (2)" }));
    await user.click(screen.getByRole("button", { name: "Закрыть" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Все записи (2)" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("адрес на талоне", () => {
  it("строка «Где» — кнопка с выбором карт, город берётся из СТО", async () => {
    const user = userEvent.setup();
    const booking: BookingPublic = {
      id: "b1",
      status: "confirmed",
      start_time: `${TOMORROW}T09:30:00+05:00`,
      end_time: `${TOMORROW}T10:00:00+05:00`,
      service_name: "Замена масла",
      service_price: 12000,
      organization_name: ORG.name,
      organization_address: ORG.address,
      organization_phone: ORG.phone,
      car_brand_model: "Toyota Camry",
      car_plate: null,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes("/bookings/") ? json(200, booking) : json(200, ORG),
      ),
    );
    render(
      <MemoryRouter initialEntries={["/b/test-sto/t/tok"]}>
        <Routes>
          <Route path="/b/:slug/t/:token" element={<TicketPage />} />
        </Routes>
      </MemoryRouter>,
    );
    const where = await screen.findAllByRole("button", { name: /Розыбакиева/ });
    await user.click(where[where.length - 1]); // последняя — строка на талоне (первая — в шапке)
    const menus = screen.getAllByRole("menuitem", { name: "2ГИС" });
    expect(menus[0]).toHaveAttribute("href", `https://2gis.kz/search/${encodeURIComponent("ул. Розыбакиева, 1, Алматы")}`);
  });
});

describe("lib/image", () => {
  it("isImageSrc принимает https и png/jpeg/webp data-URL, отвергает остальное", () => {
    expect(isImageSrc("https://cdn.example.kz/a.png")).toBe(true);
    expect(isImageSrc(PNG_URL)).toBe(true);
    expect(isImageSrc(JPEG_URL)).toBe(true);
    expect(isImageSrc("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
    expect(isImageSrc("http://insecure.example/a.png")).toBe(false);
    expect(isImageSrc("javascript:alert(1)")).toBe(false);
    expect(isImageSrc("")).toBe(false);
    expect(isImageSrc(null)).toBe(false);
  });

  it("размер data-URL считается по декодированным байтам", () => {
    expect(dataUrlBytes("data:image/png;base64," + btoa("x".repeat(300)))).toBe(300);
  });

  it("не картинка и слишком большой файл отклоняются до обработки", async () => {
    await expect(fileToDataUrl(new File(["x"], "a.pdf", { type: "application/pdf" }), "logo")).rejects.toMatchObject({
      code: "type",
    });
    await expect(fileToDataUrl(new File(["x"], "a.svg", { type: "image/svg+xml" }), "banner")).rejects.toBeInstanceOf(ImageError);
    const big = new File([new Uint8Array(11 * 1024 * 1024)], "big.png", { type: "image/png" });
    await expect(fileToDataUrl(big, "banner")).rejects.toMatchObject({ code: "size" });
  });
});
