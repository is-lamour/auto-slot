import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActionMenu, type MenuItem } from "@/components/superadmin/ActionMenu";
import SuperadminPage from "@/pages/SuperadminPage";
import type { SuperadminCompany, SuperadminOrgListItem } from "@/types";

beforeEach(() => vi.unstubAllGlobals());
afterEach(cleanup);

const items = (spy = vi.fn()): MenuItem[] => [
  { label: "Первый", ariaLabel: "Первый: X", onSelect: () => spy("first") },
  { label: "Второй", onSelect: () => spy("second") },
  { label: "Удалить…", danger: true, onSelect: () => spy("delete") },
];

const open = async (u: ReturnType<typeof userEvent.setup>) => {
  await u.click(screen.getByRole("button", { name: "Действия: X" }));
  return screen.findByRole("menu");
};

describe("ActionMenu", () => {
  it("кнопка «•••» закрыта по умолчанию: aria-haspopup, aria-expanded=false", () => {
    render(<ActionMenu label="Действия: X" items={items()} />);
    const btn = screen.getByRole("button", { name: "Действия: X" });
    expect(btn).toHaveAttribute("aria-haspopup", "menu");
    expect(btn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("открывается кликом, фокус уходит на первый пункт, список лежит в body (не внутри обёртки со скроллом)", async () => {
    const u = userEvent.setup();
    const { container } = render(
      <div className="overflow-x-auto">
        <ActionMenu label="Действия: X" items={items()} />
      </div>,
    );
    const menu = await open(u);
    expect(screen.getByRole("button", { name: "Действия: X" })).toHaveAttribute("aria-expanded", "true");
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(3);
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "Первый: X" })).toHaveFocus());
    expect(container.contains(menu)).toBe(false);
    expect(menu.parentElement).toBe(document.body);
    expect(menu).toHaveClass("fixed");
  });

  it("выбор пункта вызывает действие и закрывает меню, фокус возвращается на кнопку", async () => {
    const spy = vi.fn();
    const u = userEvent.setup();
    render(<ActionMenu label="Действия: X" items={items(spy)} />);
    await open(u);
    await u.click(screen.getByRole("menuitem", { name: "Второй" }));
    expect(spy).toHaveBeenCalledExactlyOnceWith("second");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Действия: X" })).toHaveFocus();
  });

  it("Escape закрывает меню и возвращает фокус, а выше не уходит (окно под меню не закрывается)", async () => {
    const onDocKey = vi.fn();
    document.addEventListener("keydown", onDocKey);
    const u = userEvent.setup();
    render(<ActionMenu label="Действия: X" items={items()} />);
    await open(u);
    await waitFor(() => expect(screen.getAllByRole("menuitem")[0]).toHaveFocus());
    await u.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Действия: X" })).toHaveFocus();
    expect(onDocKey).not.toHaveBeenCalled();
    document.removeEventListener("keydown", onDocKey);
  });

  it("клик снаружи закрывает меню", async () => {
    const u = userEvent.setup();
    render(
      <>
        <p>вне меню</p>
        <ActionMenu label="Действия: X" items={items()} />
      </>,
    );
    await open(u);
    await u.click(screen.getByText("вне меню"));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("стрелки, Home и End ходят по пунктам по кругу; Tab закрывает меню", async () => {
    const u = userEvent.setup();
    render(<ActionMenu label="Действия: X" items={items()} />);
    await open(u);
    const [a, b, c] = screen.getAllByRole("menuitem");
    await waitFor(() => expect(a).toHaveFocus());
    await u.keyboard("{ArrowDown}");
    expect(b).toHaveFocus();
    await u.keyboard("{ArrowDown}{ArrowDown}");
    expect(a).toHaveFocus();
    await u.keyboard("{ArrowUp}");
    expect(c).toHaveFocus();
    await u.keyboard("{Home}");
    expect(a).toHaveFocus();
    await u.keyboard("{End}");
    expect(c).toHaveFocus();
    await u.keyboard("{Tab}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("ArrowDown на кнопке открывает меню", async () => {
    const u = userEvent.setup();
    render(<ActionMenu label="Действия: X" items={items()} />);
    screen.getByRole("button", { name: "Действия: X" }).focus();
    await u.keyboard("{ArrowDown}");
    expect(await screen.findByRole("menu")).toBeInTheDocument();
  });

  it("красный пункт отделён чертой и подсвечен цветом danger", async () => {
    const u = userEvent.setup();
    render(<ActionMenu label="Действия: X" items={items()} />);
    const menu = await open(u);
    expect(within(menu).getByRole("separator")).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Удалить…" }).className).toContain("text-danger");
  });

  it("заблокированный пункт: подсказка видна, действие не срабатывает, меню остаётся, стрелки его пропускают", async () => {
    const spy = vi.fn();
    const u = userEvent.setup();
    render(
      <ActionMenu
        label="Действия: X"
        items={[
          { label: "Можно", onSelect: () => spy("ok") },
          { label: "Нельзя", disabled: true, hint: "Сначала отвяжите филиалы", onSelect: () => spy("no") },
          { label: "Тоже можно", onSelect: () => spy("ok2") },
        ]}
      />,
    );
    await open(u);
    expect(screen.getByText("Сначала отвяжите филиалы")).toBeInTheDocument();
    await u.click(screen.getByRole("menuitem", { name: /Нельзя/ }));
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBeInTheDocument();
    screen.getByRole("menuitem", { name: "Можно" }).focus();
    await u.keyboard("{ArrowDown}"); // «Нельзя» пропущен
    expect(screen.getByRole("menuitem", { name: "Тоже можно" })).toHaveFocus();
  });

  it("busy: на кнопке индикатор, кнопка заблокирована", () => {
    render(<ActionMenu label="Действия: X" items={items()} busy />);
    const btn = screen.getByRole("button", { name: "Действия: X" });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("aria-busy", "true");
    expect(btn.querySelector("svg.animate-spin")).not.toBeNull();
  });

  it("прокрутка страницы закрывает меню (оно привязано к положению кнопки)", async () => {
    const u = userEvent.setup();
    render(<ActionMenu label="Действия: X" items={items()} />);
    await open(u);
    window.dispatchEvent(new Event("scroll"));
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  });
});

describe("строки суперадминки: компактные действия и прокрутка таблицы", () => {
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const NUR: SuperadminOrgListItem = {
    id: "o1",
    name: "Нур Авто",
    slug: "nur-avto",
    phone: "+77011234567",
    address: "Алматы, ул. Абая, 1",
    city: "Алматы",
    timezone: "Asia/Almaty",
    is_active: true,
    telegram_linked: true,
    created_at: "2026-10-05T10:00:00Z",
    company_id: null,
    company_name: null,
  };
  const COMPANY: SuperadminCompany = {
    id: "c1",
    name: "Denso Service",
    slug: "denso",
    booking_url: "https://autoslot.kz/b/denso",
    branches_count: 2,
    created_at: "2026-10-06T10:00:00Z",
    owner: { state: "active", user_id: "u1", name: "Айбек", phone: "+77011112233" },
  };

  function mount() {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL(String(input), "http://localhost").pathname;
        if (path.endsWith("/organizations")) return json([NUR]);
        if (path.endsWith("/companies")) return json([COMPANY]);
        return new Response("{}", { status: 500 });
      }),
    );
    const u = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/superadmin"]}>
        <Routes>
          <Route path="/superadmin" element={<SuperadminPage />} />
        </Routes>
      </MemoryRouter>,
    );
    return u;
  }

  it("таблица СТО лежит в обёртке со скроллом по горизонтали, и ни один родитель её не срезает", async () => {
    mount();
    const table = await screen.findByRole("table");
    const wrap = table.parentElement!;
    expect(wrap).toHaveClass("overflow-x-auto", "thin-scroll", "overscroll-x-contain");
    for (let el: HTMLElement | null = wrap.parentElement; el && el !== document.body; el = el.parentElement) {
      expect(el.className).not.toMatch(/overflow-hidden/);
    }
  });

  it("в строке СТО две кнопки и «•••»; остальное — в меню; колонка действий липкая", async () => {
    const u = mount();
    const row = (await screen.findByRole("table")).querySelector("tbody tr") as HTMLElement;
    const buttons = within(row).getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Войти в панель: Нур Авто",
      "Редактировать: Нур Авто",
      "Действия: Нур Авто",
    ]);
    const actionsCell = buttons[0].closest("td")!;
    expect(actionsCell.className).toContain("md:sticky");
    expect(actionsCell.className).toContain("md:right-0");
    expect(actionsCell.className).toContain("md:bg-surface");

    await u.click(buttons[2]);
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((i) => i.getAttribute("aria-label"))).toEqual([
      "Ссылки привязки: Нур Авто",
      "Пригласить владельца СТО: Нур Авто",
      "Удалить СТО: Нур Авто",
    ]);
    expect(within(menu).getByRole("menuitem", { name: "Удалить СТО: Нур Авто" }).className).toContain("text-danger");
  });

  it("карточный вид до md: строки — блоки, таблица включается только с md", async () => {
    mount();
    const table = await screen.findByRole("table");
    expect(table.querySelector("thead")!.className).toContain("md:table-header-group");
    const row = table.querySelector("tbody tr")!;
    expect(row.className).toContain("block");
    expect(row.className).toContain("md:table-row");
    expect(row.className).not.toMatch(/(^|\s)sm:table-row/);
  });

  it("вкладка «Сети»: «Открыть» и «Войти в панель» кнопками, остальное в меню, удаление заблокировано при филиалах", async () => {
    const u = mount();
    await u.click(await screen.findByRole("tab", { name: /Сети/ }));
    const item = (await screen.findByText("Denso Service")).closest("li")!;
    expect(within(item).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Открыть сеть: Denso Service",
      "Войти в панель: Denso Service",
      "Действия: Denso Service",
    ]);
    await u.click(within(item).getByRole("button", { name: "Действия: Denso Service" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((i) => i.getAttribute("aria-label"))).toEqual([
      "Перевыпустить доступ: Denso Service",
      "Пригласить владельца: Denso Service",
      "Редактировать сеть: Denso Service",
      "Удалить сеть: Denso Service",
    ]);
    const del = within(menu).getByRole("menuitem", { name: "Удалить сеть: Denso Service" });
    expect(del).toHaveAttribute("aria-disabled", "true");
    expect(within(menu).getByText("Сначала отвяжите или удалите филиалы")).toBeInTheDocument();
  });
});
