import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClientTopBar } from "@/components/booking/ClientTopBar";
import { ColorSchemeProvider } from "@/components/ui/ColorSchemeProvider";
import { ColorSchemeSwitcher } from "@/components/ui/ColorSchemeSwitcher";
import {
  COLOR_SCHEME_KEY,
  THEME_COLORS,
  applyColorScheme,
  readStoredColorScheme,
  resolveColorScheme,
  setStoredColorScheme,
} from "@/lib/colorScheme";
import { BRAND_MIN_CONTRAST, brandForScheme, hslToRgb, parseHex, rgbToHsl, themeStyle } from "@/lib/theme";
import Landing from "@/pages/Landing";
import LoginPage from "@/pages/admin/LoginPage";
import BookingEntry from "@/pages/client/BookingEntry";
import TicketPage from "@/pages/client/TicketPage";
import SuperadminPage from "@/pages/SuperadminPage";
import { t } from "@/lib/strings";
import type { OrganizationPublic } from "@/types";

/* Цветовая схема light / dark / system: хранение, разрешение, init-скрипт, переключатель, подстройка бренда.
   Это клиентское состояние: на любое переключение — ни одного сетевого запроса (demo_forbidden не затрагивается). */

const root = document.documentElement;
const attr = () => root.getAttribute("data-color-scheme");
const metaEl = () => document.querySelector('meta[name="theme-color"]');
const metaColor = () => metaEl()?.getAttribute("content");

/** Управляемая тема ОС: matchMedia с подпиской на change. */
function stubSystem(initialDark: boolean) {
  let dark = initialDark;
  const listeners = new Set<(e: { matches: boolean }) => void>();
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return query.includes("dark") ? dark : false;
    },
    media: query,
    addEventListener: (_: string, l: (e: { matches: boolean }) => void) => listeners.add(l),
    removeEventListener: (_: string, l: (e: { matches: boolean }) => void) => listeners.delete(l),
  }));
  return {
    setDark(next: boolean) {
      dark = next;
      act(() => listeners.forEach((l) => l({ matches: next })));
    },
    listenerCount: () => listeners.size,
  };
}

const resetDocument = () => {
  root.removeAttribute("data-color-scheme");
  document.head.innerHTML = '<meta name="theme-color" content="#eeeff0" media="(prefers-color-scheme: light)">';
};

beforeEach(resetDocument);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetDocument();
});

describe("lib/colorScheme: хранение и разрешение", () => {
  it("пустое хранилище → system", () => {
    expect(readStoredColorScheme()).toBe("system");
  });

  it("возвращает сохранённое допустимое значение", () => {
    for (const v of ["light", "dark", "system"] as const) {
      localStorage.setItem(COLOR_SCHEME_KEY, v);
      expect(readStoredColorScheme()).toBe(v);
    }
  });

  it("мусор в хранилище → system", () => {
    for (const v of ["", "Dark", "auto", "{}", "null"]) {
      localStorage.setItem(COLOR_SCHEME_KEY, v);
      expect(readStoredColorScheme()).toBe("system");
    }
  });

  it("недоступное хранилище не роняет чтение и запись; выбор живёт в памяти до перезагрузки", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    expect(() => setStoredColorScheme("dark")).not.toThrow();
    expect(readStoredColorScheme()).toBe("dark");
    setStoredColorScheme("system"); // не оставляем «память» следующим тестам
    expect(readStoredColorScheme()).toBe("system");
  });

  it("resolveColorScheme: явный выбор не зависит от ОС, system следует за ней", () => {
    expect(resolveColorScheme("light", true)).toBe("light");
    expect(resolveColorScheme("dark", false)).toBe("dark");
    expect(resolveColorScheme("system", true)).toBe("dark");
    expect(resolveColorScheme("system", false)).toBe("light");
  });

  it("без matchMedia (старый браузер, jsdom) system → light", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(resolveColorScheme("system")).toBe("light");
  });

  it("applyColorScheme: атрибут на <html>, один theme-color без media; метатег создаётся, если его нет", () => {
    applyColorScheme("dark");
    expect(attr()).toBe("dark");
    expect(metaColor()).toBe(THEME_COLORS.dark);
    expect(metaEl()?.hasAttribute("media")).toBe(false);

    document.head.innerHTML = "";
    applyColorScheme("light");
    expect(attr()).toBe("light");
    expect(document.querySelectorAll('meta[name="theme-color"]')).toHaveLength(1);
    expect(metaColor()).toBe(THEME_COLORS.light);
  });
});

describe("public/color-scheme-init.js совпадает с TS-логикой", () => {
  const source = readFileSync(resolve(import.meta.dirname, "../../public/color-scheme-init.js"), "utf-8");

  const run = (stored: string | null, prefersDark: boolean | "no-matchmedia", brokenStorage = false) => {
    localStorage.clear();
    if (stored !== null) localStorage.setItem(COLOR_SCHEME_KEY, stored);
    if (prefersDark === "no-matchmedia") vi.stubGlobal("matchMedia", undefined);
    else stubSystem(prefersDark);
    if (brokenStorage) {
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("SecurityError");
      });
    }
    return {
      script() {
        resetDocument();
        new Function(source)();
        return { scheme: attr(), color: metaColor(), media: metaEl()?.hasAttribute("media") };
      },
      app() {
        resetDocument();
        applyColorScheme(resolveColorScheme(readStoredColorScheme()));
        return { scheme: attr(), color: metaColor(), media: metaEl()?.hasAttribute("media") };
      },
    };
  };

  const stored = [null, "light", "dark", "system", "garbage"] as const;
  for (const value of stored) {
    for (const dark of [true, false] as const) {
      it(`хранилище ${JSON.stringify(value)}, ОС ${dark ? "тёмная" : "светлая"}`, () => {
        const r = run(value, dark);
        const fromScript = r.script();
        expect(fromScript).toEqual(r.app());
        expect(fromScript.media).toBe(false);
        const expected = value === "dark" ? "dark" : value === "light" ? "light" : dark ? "dark" : "light";
        expect(fromScript.scheme).toBe(expected);
        expect(fromScript.color).toBe(THEME_COLORS[expected]);
      });
    }
  }

  it("без matchMedia и при сломанном хранилище — одинаково (light)", () => {
    const noMedia = run("system", "no-matchmedia");
    expect(noMedia.script()).toEqual(noMedia.app());
    expect(noMedia.script().scheme).toBe("light");
    vi.unstubAllGlobals();

    const broken = run("dark", true, true);
    expect(broken.script()).toEqual(broken.app());
    expect(broken.script().scheme).toBe("dark"); // оба откатываются к system → ОС тёмная
  });
});

describe("ColorSchemeProvider + переключатель", () => {
  const renderSwitcher = () =>
    render(
      <ColorSchemeProvider>
        <ColorSchemeSwitcher />
      </ColorSchemeProvider>,
    );
  const trigger = (name: string | RegExp = /Цветовая схема/) => screen.getByRole("button", { name });

  it("первая загрузка: localStorage пуст — подхватывается тема ОС (тёмная)", () => {
    stubSystem(true);
    renderSwitcher();
    expect(attr()).toBe("dark");
    expect(metaColor()).toBe(THEME_COLORS.dark);
    expect(trigger()).toHaveAccessibleName("Цветовая схема: Системная");
  });

  it("первая загрузка: светлая ОС → light", () => {
    stubSystem(false);
    renderSwitcher();
    expect(attr()).toBe("light");
    expect(metaColor()).toBe(THEME_COLORS.light);
  });

  it("явный выбор фиксируется независимо от ОС и пишется в autoslot_color_scheme", async () => {
    const system = stubSystem(false);
    renderSwitcher();

    await userEvent.click(trigger());
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Тёмная" }));
    expect(attr()).toBe("dark");
    expect(metaColor()).toBe(THEME_COLORS.dark);
    expect(localStorage.getItem("autoslot_color_scheme")).toBe("dark");
    expect(trigger()).toHaveAccessibleName("Цветовая схема: Тёмная");

    system.setDark(true);
    system.setDark(false);
    expect(attr()).toBe("dark"); // ОС поменялась — выбор остался

    await userEvent.click(trigger());
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Светлая" }));
    system.setDark(true);
    expect(attr()).toBe("light");
    expect(localStorage.getItem(COLOR_SCHEME_KEY)).toBe("light");
  });

  it("при system смена темы ОС применяется сразу, без перезагрузки", () => {
    const system = stubSystem(false);
    renderSwitcher();
    expect(attr()).toBe("light");

    system.setDark(true);
    expect(attr()).toBe("dark");
    expect(metaColor()).toBe(THEME_COLORS.dark);

    system.setDark(false);
    expect(attr()).toBe("light");
    expect(metaColor()).toBe(THEME_COLORS.light);
  });

  it("выбор из другой вкладки (storage) подхватывается", () => {
    stubSystem(false);
    renderSwitcher();
    expect(attr()).toBe("light");

    localStorage.setItem(COLOR_SCHEME_KEY, "dark");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: COLOR_SCHEME_KEY, newValue: "dark" }));
    });
    expect(attr()).toBe("dark");

    localStorage.clear();
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: null }));
    });
    expect(attr()).toBe("light"); // clear() → system → светлая ОС
  });

  it("размонтирование снимает подписки на ОС", () => {
    const system = stubSystem(false);
    const { unmount } = renderSwitcher();
    expect(system.listenerCount()).toBe(1);
    unmount();
    expect(system.listenerCount()).toBe(0);
  });

  it("переключение — чисто клиентское: ни одного сетевого запроса", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    stubSystem(false);
    renderSwitcher();
    for (const name of ["Тёмная", "Светлая", "Системная"]) {
      await userEvent.click(trigger());
      await userEvent.click(screen.getByRole("menuitemradio", { name }));
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("меню: роли, aria-checked, стрелки и Esc с возвратом фокуса", async () => {
    stubSystem(false);
    renderSwitcher();
    const button = trigger();
    expect(button).toHaveAttribute("aria-haspopup", "menu");
    expect(button).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    const items = screen.getAllByRole("menuitemradio");
    expect(items.map((i) => i.textContent)).toEqual(["Светлая", "Тёмная", "Системная"]);
    expect(items.map((i) => i.getAttribute("aria-checked"))).toEqual(["false", "false", "true"]);
    expect(items[2]).toHaveFocus(); // фокус — на выбранном пункте

    await userEvent.keyboard("{ArrowDown}");
    expect(items[0]).toHaveFocus(); // по кругу
    await userEvent.keyboard("{End}");
    expect(items[2]).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    expect(items[1]).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it("клик вне меню закрывает его", async () => {
    stubSystem(false);
    render(
      <ColorSchemeProvider>
        <ColorSchemeSwitcher />
        <p>снаружи</p>
      </ColorSchemeProvider>,
    );
    await userEvent.click(trigger());
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await userEvent.click(screen.getByText("снаружи"));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("ArrowDown на кнопке открывает меню", async () => {
    stubSystem(false);
    renderSwitcher();
    trigger().focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });
});

describe("переключатель в шапках страниц", () => {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const mockApi = (routes: Record<string, () => Response>) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL(String(input), "http://localhost").pathname.replace("/api/v1", "");
        return routes[path]?.() ?? json(404, { detail: "Не найдено", code: "not_found" });
      }),
    );
  const ORG: OrganizationPublic = {
    name: "Тёмный Бренд",
    slug: "dark-brand",
    phone: "+77011234567",
    address: "ул. Абая, 1",
    city: "Алматы",
    timezone: "Asia/Almaty",
    currency: "KZT",
    auto_confirm: true,
    online_booking: true,
    theme: { brand: "#1f2a44" },
    services: [{ id: "s1", name: "Замена масла", description: null, price: 12000, duration_minutes: 30 }],
  };
  const switcher = () => screen.getByRole("button", { name: /^Цветовая схема/ });

  it("лендинг /: переключатель в шапке", () => {
    render(
      <MemoryRouter>
        <Landing />
      </MemoryRouter>,
    );
    expect(switcher()).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "AutoSlot — на главную" })).toBeInTheDocument();
  });

  it("вход в кабинет /admin/login: переключатель есть", async () => {
    mockApi({});
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );
    expect(switcher()).toBeInTheDocument();
  });

  it("страница записи /b/:slug: переключатель виден, бренд подстраивается под тёмную схему", async () => {
    mockApi({ "/public/dark-brand": () => json(200, ORG) });
    stubSystem(true);
    const { container } = render(
      <ColorSchemeProvider>
        <MemoryRouter initialEntries={["/b/dark-brand"]}>
          <Routes>
            <Route path="/b/:slug" element={<BookingEntry />} />
          </Routes>
        </MemoryRouter>
      </ColorSchemeProvider>,
    );
    expect(switcher()).toBeInTheDocument(); // и пока грузится
    await screen.findByRole("heading", { name: "Тёмный Бренд" });

    const page = container.querySelector<HTMLElement>(".client-ui")!;
    const [h, s, l] = rgbToHsl(parseHex("#1f2a44")!);
    const asSet = `${h} ${s}% ${l}%`;
    expect(page.style.getPropertyValue("--brand")).not.toBe(asSet); // тёмная ОС: бренд осветлён

    await userEvent.click(switcher());
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Светлая" }));
    expect(page.style.getPropertyValue("--brand")).toBe(asSet); // светлая схема — бренд как задан
  });

  it("талон /b/:slug/t/:token: переключатель есть и в состоянии ошибки", async () => {
    mockApi({});
    render(
      <MemoryRouter initialEntries={["/b/x/t/abc"]}>
        <Routes>
          <Route path="/b/:slug/t/:token" element={<TicketPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(switcher()).toBeInTheDocument(); // пока грузится
    await screen.findByRole("heading", { name: t.ticket.notFoundTitle });
    expect(switcher()).toBeInTheDocument();
  });

  it("суперадминка /superadmin: переключатель в шапке рядом с «Выйти», выбор применяется", async () => {
    mockApi({
      "/superadmin/auth/session": () => new Response(null, { status: 204 }),
      "/superadmin/organizations": () => json(200, []),
      "/superadmin/companies": () => json(200, []),
    });
    stubSystem(false);
    render(
      <ColorSchemeProvider>
        <MemoryRouter initialEntries={["/superadmin"]}>
          <Routes>
            <Route path="/superadmin" element={<SuperadminPage />} />
          </Routes>
        </MemoryRouter>
      </ColorSchemeProvider>,
    );
    const header = (await screen.findByRole("heading", { name: "Суперадмин AutoSlot" })).closest("header")!;
    const button = within(header).getByRole("button", { name: /^Цветовая схема/ });
    expect(within(header).getByRole("button", { name: "Выйти" })).toBeInTheDocument();

    await userEvent.click(button);
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Тёмная" }));
    expect(attr()).toBe("dark");
    expect(localStorage.getItem(COLOR_SCHEME_KEY)).toBe("dark");
  });

  it("ClientTopBar: ссылка «назад» слева, переключатель справа", () => {
    render(
      <ClientTopBar>
        <a href="/b/net">← Другой филиал</a>
      </ClientTopBar>,
    );
    expect(screen.getByRole("link", { name: "← Другой филиал" })).toBeInTheDocument();
    expect(switcher()).toBeInTheDocument();
  });
});

describe("themeStyle: бренд в светлой и тёмной схемах", () => {
  const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  const lum = ([r, g, b]: [number, number, number]) => {
    const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const hslVar = (v: string): [number, number, number] => {
    const m = /^([\d.]+) ([\d.]+)% ([\d.]+)%$/.exec(v)!;
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  };
  // Самая светлая тёмная поверхность интерфейса (--surface админки) и поверхность .client-ui
  const SURFACES = [hslToRgb([216, 12, 12]), hslToRgb([222, 16, 11])];

  const style = (brand: string, scheme: "light" | "dark") =>
    themeStyle({ brand }, scheme) as Record<string, string>;

  it("по умолчанию схема light — прежнее поведение, значения не меняются", () => {
    expect(themeStyle({ brand: "#2563eb" })).toEqual(themeStyle({ brand: "#2563eb" }, "light"));
  });

  it("светлый бренд (жёлтый #ffc400) одинаков в обеих схемах", () => {
    expect(style("#ffc400", "dark")).toEqual(style("#ffc400", "light"));
  });

  it("светлая схема бренд не трогает вовсе, даже тёмный", () => {
    const [h, s, l] = rgbToHsl(parseHex("#1f2a44")!);
    expect(style("#1f2a44", "light")["--brand"]).toBe(`${h} ${s}% ${l}%`);
  });

  it("тёмный бренд в тёмной схеме осветляется до контраста ≥ 3:1 с поверхностью, оттенок сохраняется", () => {
    const original = rgbToHsl(parseHex("#1f2a44")!);
    const s = style("#1f2a44", "dark");
    const [h, , l] = hslVar(s["--brand"]);
    expect(l).toBeGreaterThan(original[2]);
    expect(Math.abs(h - original[0])).toBeLessThan(2);
    const rgb = hslToRgb(hslVar(s["--brand"]));
    for (const surface of SURFACES) expect(contrast(lum(rgb), lum(surface))).toBeGreaterThanOrEqual(BRAND_MIN_CONTRAST);
  });

  it("чёрный бренд тоже получает видимую заливку в тёмной схеме", () => {
    const rgb = brandForScheme([0, 0, 0], "dark");
    for (const surface of SURFACES) expect(contrast(lum(rgb), lum(surface))).toBeGreaterThanOrEqual(BRAND_MIN_CONTRAST);
  });

  it("текст на заливке читаем в обеих схемах для любого оттенка (≥ 4:1)", () => {
    for (let hue = 0; hue < 360; hue += 15) {
      for (const sat of [30, 100]) {
        for (const light of [8, 30, 50, 70, 92]) {
          const hex = "#" + hslToRgb([hue, sat, light]).map((v) => v.toString(16).padStart(2, "0")).join("");
          for (const scheme of ["light", "dark"] as const) {
            const s = style(hex, scheme);
            const fill = hslToRgb(hslVar(s["--brand"]));
            const fg = hslVar(s["--brand-foreground"]);
            const text = hslToRgb(fg);
            expect(contrast(lum(fill), lum(text)), `${hex} ${scheme}`).toBeGreaterThanOrEqual(4);
            expect(["216 12% 12%", "0 0% 100%"]).toContain(s["--brand-foreground"]); // только тёмный или белый
          }
        }
      }
    }
  });

  it("мусор в бренде по-прежнему игнорируется", () => {
    expect(themeStyle({ brand: "javascript:alert(1)" }, "dark")).toEqual({});
  });
});
