import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";
import {
  DEMO_BOOKING_PATH,
  DEMO_SLUG,
  NAV_ITEMS,
  SECTION_IDS,
  WHATSAPP_CONNECT_URL,
  WHATSAPP_DEMO_FALLBACK_URL,
} from "@/components/landing/config";
import Landing from "@/pages/Landing";

/* B2B-лендинг «/»: ссылки и кнопки, демо по ролям, якоря, SPA-переход на вход, живые маршруты. */

const WHATSAPP_URL_FROM_BRIEF =
  "https://wa.me/77076501190?text=%D0%97%D0%B4%D1%80%D0%B0%D0%B2%D1%81%D1%82%D0%B2%D1%83%D0%B9%D1%82%D0%B5!%20%D0%A5%D0%BE%D1%87%D1%83%20%D0%BF%D0%BE%D0%B4%D0%BA%D0%BB%D1%8E%D1%87%D0%B8%D1%82%D1%8C%20AutoSlot";

const scrollIntoView = vi.fn();

function renderLanding() {
  return render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/admin/login" element={<h1>Вход (заглушка)</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  scrollIntoView.mockClear();
  Element.prototype.scrollIntoView = scrollIntoView;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("лендинг: ссылки и контакты", () => {
  it("демо-слаг и ссылки WhatsApp совпадают с ТЗ", () => {
    expect(DEMO_SLUG).toBe("test-sto");
    expect(DEMO_BOOKING_PATH).toBe("/b/test-sto");
    expect(WHATSAPP_CONNECT_URL).toBe(WHATSAPP_URL_FROM_BRIEF);
    expect(decodeURIComponent(WHATSAPP_DEMO_FALLBACK_URL.split("text=")[1])).toBe(
      "Здравствуйте! Хочу посмотреть демо-кабинет AutoSlot",
    );
  });

  it("герой: основная кнопка открывает демо-запись в новой вкладке", () => {
    renderLanding();
    const cta = screen.getByRole("link", { name: /Попробовать демо-запись/ });
    expect(cta).toHaveAttribute("href", "/b/test-sto");
    expect(cta).toHaveAttribute("target", "_blank");
    expect(cta.getAttribute("rel")).toContain("noopener");
  });

  it("герой: «Подключить автосервис» плавно скроллит к блоку контактов", async () => {
    renderLanding();
    await userEvent.click(screen.getByRole("button", { name: "Подключить автосервис" }));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.contexts[0]).toBe(document.getElementById(SECTION_IDS.contact));
    expect(scrollIntoView.mock.calls[0][0]).toMatchObject({ behavior: "smooth" });
  });

  it("при «уменьшить движение» скролл мгновенный", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {} }));
    renderLanding();
    await userEvent.click(screen.getByRole("button", { name: "Подключить автосервис" }));
    expect(scrollIntoView.mock.calls[0][0]).toMatchObject({ behavior: "auto" });
  });

  it("блок контактов: WhatsApp с номером и Telegram @is_bss", () => {
    renderLanding();
    const contact = document.getElementById(SECTION_IDS.contact)!;
    const wa = within(contact).getByRole("link", { name: /WhatsApp \+7 707 650 1190/ });
    expect(wa).toHaveAttribute("href", WHATSAPP_URL_FROM_BRIEF);
    expect(wa).toHaveAttribute("target", "_blank");
    const tg = within(contact).getByRole("link", { name: /Telegram @is_bss/ });
    expect(tg).toHaveAttribute("href", "https://t.me/is_bss");
    expect(tg).toHaveAttribute("target", "_blank");
  });

  it("шапка: быстрая кнопка WhatsApp", () => {
    renderLanding();
    const header = screen.getByRole("banner");
    expect(within(header).getByRole("link", { name: "Написать в WhatsApp" })).toHaveAttribute("href", WHATSAPP_URL_FROM_BRIEF);
  });

  it("«Вход для СТО» в шапке и футере ведёт на /admin/login без перезагрузки", async () => {
    renderLanding();
    expect(within(screen.getByRole("contentinfo")).getByRole("link", { name: "Вход для СТО" })).toHaveAttribute(
      "href",
      "/admin/login",
    );
    await userEvent.click(within(screen.getByRole("banner")).getByRole("link", { name: "Вход для СТО" }));
    expect(screen.getByRole("heading", { name: "Вход (заглушка)" })).toBeInTheDocument();
  });

  it("в футере нет ссылки на суперадминку", () => {
    renderLanding();
    expect(document.querySelector('a[href^="/superadmin"]')).toBeNull();
  });
});

describe("лендинг: навигация по якорям", () => {
  it("каждый пункт меню указывает на существующую секцию и скроллит к ней", async () => {
    renderLanding();
    const nav = screen.getByRole("navigation", { name: "Разделы страницы" });
    expect(NAV_ITEMS.map((i) => i.id)).toEqual(["features", "demo", "how", "pricing"]);
    for (const item of NAV_ITEMS) {
      const link = within(nav).getByRole("link", { name: item.label });
      expect(link).toHaveAttribute("href", `#${item.id}`);
      const target = document.getElementById(item.id);
      expect(target).not.toBeNull();
      scrollIntoView.mockClear();
      await userEvent.click(link);
      expect(scrollIntoView.mock.contexts[0]).toBe(target);
    }
  });
});

describe("лендинг: демо по ролям", () => {
  it("по умолчанию открыта вкладка клиента с кнопкой на демо-запись", () => {
    renderLanding();
    expect(screen.getByRole("tab", { name: "Для клиента" })).toHaveAttribute("aria-selected", "true");
    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getByText(/за 40 секунд со смартфона без установки приложений/)).toBeInTheDocument();
    const cta = within(panel).getByRole("link", { name: /Открыть демо-запись клиента/ });
    expect(cta).toHaveAttribute("href", "/b/test-sto");
    expect(cta).toHaveAttribute("target", "_blank");
  });

  it("вкладка мастера: карточка Telegram, смена и кнопка входа в демо-кабинет (не ссылка на виджет)", async () => {
    renderLanding();
    await userEvent.click(screen.getByRole("tab", { name: "Для мастера" }));
    expect(screen.getByRole("tab", { name: "Для мастера" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Для клиента" })).toHaveAttribute("aria-selected", "false");
    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getByText(/мгновенные уведомления в Telegram о новом клиенте/)).toBeInTheDocument();
    const card = within(panel).getByRole("figure", { name: "Пример уведомления Telegram-бота" });
    expect(card).toHaveTextContent("Новая запись на СТО");
    expect(card).toHaveTextContent("Подтвердить");
    expect(within(panel).getByRole("region", { name: "Пример списка записей на смену" })).toHaveTextContent("Моя смена");

    expect(within(panel).getByRole("button", { name: /Войти в демо-кабинет мастера/ })).toBeInTheDocument();
    expect(within(panel).getByText("Уведомления также приходят в Telegram")).toBeInTheDocument();
    expect(within(panel).queryAllByRole("link")).toHaveLength(0); // ни /b/test-sto, ни WhatsApp
  });

  it("вкладка владельца: превью загрузки постов и кнопка входа в демо-кабинет владельца", async () => {
    renderLanding();
    await userEvent.click(screen.getByRole("tab", { name: "Для владельца / управляющего" }));
    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getByText(/Общая загрузка всех постов/)).toBeInTheDocument();
    expect(panel).toHaveTextContent("Загрузка постов");
    expect(within(panel).getByRole("button", { name: /Войти в демо-кабинет владельца/ })).toBeInTheDocument();
    expect(within(panel).queryAllByRole("link")).toHaveLength(0);
  });

  it("стрелки переключают вкладки по кругу и переносят фокус", async () => {
    renderLanding();
    const client = screen.getByRole("tab", { name: "Для клиента" });
    client.focus();
    await userEvent.keyboard("{ArrowRight}");
    const master = screen.getByRole("tab", { name: "Для мастера" });
    expect(master).toHaveAttribute("aria-selected", "true");
    expect(master).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Для владельца / управляющего" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("лендинг: содержимое секций и маршруты", () => {
  it("тариф: 14 дней бесплатно, без карты, условия обсуждаются индивидуально", () => {
    renderLanding();
    const pricing = document.getElementById(SECTION_IDS.pricing)!;
    expect(pricing).toHaveTextContent("14 дней бесплатного тестового периода");
    expect(pricing).toHaveTextContent("Без привязки банковской карты");
    expect(pricing).toHaveTextContent("индивидуально");
    expect(pricing.textContent).not.toMatch(/\d\s?₸|тенге|₸/);
  });

  it("три шага и три возможности из ТЗ", () => {
    renderLanding();
    const how = document.getElementById(SECTION_IDS.how)!;
    expect(within(how).getAllByRole("listitem")).toHaveLength(3);
    const features = document.getElementById(SECTION_IDS.features)!;
    for (const t of ["Запись 24/7", "Управление постами", "Без обучения и ПК"]) {
      expect(within(features).getByRole("heading", { name: t })).toBeInTheDocument();
    }
  });

  it("корень рисует лендинг, а неизвестный адрес по-прежнему даёт 404", async () => {
    window.history.pushState({}, "", "/");
    const { unmount } = render(<App />);
    // Лендинг — ленивый чанк: сначала заглушка загрузки, потом страница
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Онлайн-запись для автосервисов");
    unmount();
    window.history.pushState({}, "", "/нет-такой-страницы");
    render(<App />);
    expect(screen.getByRole("heading", { name: "Страница не найдена" })).toBeInTheDocument();
    window.history.pushState({}, "", "/");
  });
});

describe("лендинг: вход в демо-кабинеты", () => {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  function stubTab() {
    const tab = {
      opener: "x" as unknown,
      document: { title: "", body: { textContent: "" } },
      location: { href: "" },
      close: vi.fn(),
    };
    const open = vi.fn(() => tab);
    vi.stubGlobal("open", open);
    return { tab, open };
  }

  const tabNames = { master: "Для мастера", owner: "Для владельца / управляющего" } as const;

  for (const [role, label] of [
    ["master", /Войти в демо-кабинет мастера/],
    ["owner", /Войти в демо-кабинет владельца/],
  ] as const) {
    it(`клик «${role}» запрашивает demo-login и открывает кабинет в новой вкладке`, async () => {
      const { tab, open } = stubTab();
      const fetchMock = vi.fn(async () => json(200, { login_url: "/admin/auth?token=abc123", expires_in_minutes: 2 }));
      vi.stubGlobal("fetch", fetchMock);
      renderLanding();
      if (role !== "master") await userEvent.click(screen.getByRole("tab", { name: tabNames[role] }));
      else await userEvent.click(screen.getByRole("tab", { name: tabNames.master }));

      await userEvent.click(screen.getByRole("button", { name: label }));

      await waitFor(() => expect(tab.location.href).toBe("/admin/auth?token=abc123"));
      expect(open).toHaveBeenCalledWith("", "_blank"); // вкладка открывается синхронно по клику
      expect(tab.opener).toBeNull();
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe("/api/v1/public/demo-login");
      expect(init.method).toBe("POST");
      expect(JSON.parse(String(init.body))).toEqual({ role });
    });
  }

  it("ошибка сервера: вкладка закрывается, показывается понятный текст и запасной WhatsApp", async () => {
    const { tab } = stubTab();
    vi.stubGlobal("fetch", vi.fn(async () => json(503, { detail: "x", code: "demo_unavailable" })));
    renderLanding();
    await userEvent.click(screen.getByRole("tab", { name: tabNames.owner }));
    await userEvent.click(screen.getByRole("button", { name: /Войти в демо-кабинет владельца/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Демо-кабинет сейчас недоступен");
    expect(tab.close).toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Показать демо в WhatsApp" })).toHaveAttribute("href", WHATSAPP_DEMO_FALLBACK_URL);
    expect(screen.getByRole("button", { name: /Войти в демо-кабинет владельца/ })).toBeEnabled();
  });

  it("лимит запросов (429) объясняется отдельным текстом", async () => {
    stubTab();
    vi.stubGlobal("fetch", vi.fn(async () => json(429, { detail: "Слишком много", code: "rate_limited" })));
    renderLanding();
    await userEvent.click(screen.getByRole("tab", { name: tabNames.master }));
    await userEvent.click(screen.getByRole("button", { name: /Войти в демо-кабинет мастера/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Слишком много попыток");
  });

  it("если браузер заблокировал новую вкладку, даётся ссылка для ручного открытия", async () => {
    vi.stubGlobal("open", vi.fn(() => null));
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { login_url: "/admin/auth?token=zzz", expires_in_minutes: 2 })));
    renderLanding();
    await userEvent.click(screen.getByRole("tab", { name: tabNames.master }));
    await userEvent.click(screen.getByRole("button", { name: /Войти в демо-кабинет мастера/ }));
    const link = await screen.findByRole("link", { name: "Открыть демо-кабинет" });
    expect(link).toHaveAttribute("href", "/admin/auth?token=zzz");
    expect(link).toHaveAttribute("target", "_blank");
  });
});
