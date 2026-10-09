import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BookingEntry from "@/pages/client/BookingEntry";
import type { CompanyPublic, OrganizationPublic } from "@/types";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const notFound = () => json(404, { detail: "Не найдено", code: "not_found" });

const COMPANY: CompanyPublic = {
  name: "Denso Service",
  slug: "denso",
  branches: [
    { name: "Denso Север", slug: "denso-north", address: "ул. Абая, 1", city: "Алматы", phone: "+77011234567", online_booking: true },
    { name: "Denso Юг", slug: "denso-south", address: "пр. Аль-Фараби, 5", city: "Алматы", phone: "+77017654321", online_booking: false },
  ],
};

const BRANCH: OrganizationPublic = {
  name: "Denso Север",
  slug: "denso-north",
  phone: "+77011234567",
  address: "ул. Абая, 1",
  city: "Алматы",
  timezone: "Asia/Almaty",
  currency: "KZT",
  auto_confirm: true,
  online_booking: true,
  services: [{ id: "s1", name: "Замена масла", description: null, price: 12000, duration_minutes: 30 }],
};

function mockApi(routes: Record<string, () => Response>) {
  const paths: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), "http://localhost").pathname.replace("/api/v1", "");
      paths.push(path);
      return routes[path]?.() ?? json(404, { detail: `no mock for ${path}`, code: "not_found" });
    }),
  );
  return paths;
}

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/b/:slug" element={<BookingEntry />} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => vi.unstubAllGlobals());
afterEach(cleanup);

describe("витрина сети /b/<company-slug>", () => {
  it("если СТО с таким адресом нет, показывает карточки филиалов с адресами", async () => {
    mockApi({ "/public/denso": notFound, "/public-companies/denso": () => json(200, COMPANY) });
    renderAt("/b/denso");

    expect(await screen.findByRole("heading", { name: "Denso Service" })).toBeInTheDocument();
    expect(screen.getByText("Выберите филиал")).toBeInTheDocument();

    const list = screen.getByRole("list", { name: "Филиалы сети" });
    const cards = within(list).getAllByRole("link");
    expect(cards.map((c) => c.getAttribute("href"))).toEqual(["/b/denso-north", "/b/denso-south"]);
    expect(within(cards[0]).getByText("Denso Север")).toBeInTheDocument();
    expect(within(cards[0]).getByText(/ул\. Абая, 1, Алматы/)).toBeInTheDocument();
    // у филиала без Telegram — пометка, но он остаётся ссылкой (страница филиала сама объяснит и даст позвонить)
    expect(within(cards[1]).getByText("Онлайн-запись недоступна")).toBeInTheDocument();
    expect(within(cards[0]).queryByText("Онлайн-запись недоступна")).not.toBeInTheDocument();
  });

  it("тап по карточке открывает выбор услуги именно в этом филиале, есть возврат к списку", async () => {
    const paths = mockApi({
      "/public/denso": notFound,
      "/public-companies/denso": () => json(200, COMPANY),
      "/public/denso-north": () => json(200, BRANCH),
    });
    const user = userEvent.setup();
    renderAt("/b/denso");

    await user.click(await screen.findByRole("link", { name: /Denso Север/ }));

    expect(await screen.findByText("Замена масла")).toBeInTheDocument();
    expect(paths).toContain("/public/denso-north");
    const back = screen.getByRole("link", { name: /Другой филиал/ });
    expect(back).toHaveAttribute("href", "/b/denso");

    await user.click(back);
    expect(await screen.findByRole("heading", { name: "Denso Service" })).toBeInTheDocument();
  });

  it("прямая ссылка филиала работает как раньше и не запрашивает витрину сети", async () => {
    const paths = mockApi({ "/public/denso-north": () => json(200, BRANCH) });
    renderAt("/b/denso-north");

    expect(await screen.findByText("Замена масла")).toBeInTheDocument();
    expect(paths).toEqual(["/public/denso-north"]);
    expect(screen.queryByRole("link", { name: /Другой филиал/ })).not.toBeInTheDocument();
  });

  it("неизвестный адрес: ни СТО, ни сети — «Такого СТО нет»", async () => {
    mockApi({});
    renderAt("/b/nope");
    expect(await screen.findByText("Такого СТО нет")).toBeInTheDocument();
  });

  it("ошибка сервера на витрине даёт «Повторить», а не «нет такого СТО»", async () => {
    let fail = true;
    mockApi({
      "/public/denso": notFound,
      "/public-companies/denso": () => (fail ? json(500, { detail: "Сервис недоступен" }) : json(200, COMPANY)),
    });
    const user = userEvent.setup();
    renderAt("/b/denso");

    expect(await screen.findByText("Сервис недоступен")).toBeInTheDocument();
    expect(screen.queryByText("Такого СТО нет")).not.toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole("button", { name: /Повторить/ }));
    expect(await screen.findByRole("heading", { name: "Denso Service" })).toBeInTheDocument();
  });
});
