import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isReservedSlug, isValidSlug, slugify, SLUG_MAX } from "@/lib/slugify";
import { ownerMessage, whatsappLink } from "@/lib/superadminMessage";
import SuperadminLoginPage from "@/pages/SuperadminLoginPage";
import SuperadminPage from "@/pages/SuperadminPage";
import type {
  SuperadminOrgCreated,
  SuperadminOrgLinks,
  SuperadminOrgListItem,
  SuperadminOrgUpdated,
} from "@/types";
import { pickAction } from "./menu";

const KEY = "k".repeat(40);
const DEV_KEY = "dev-superadmin-secret-key-123456";

const CREATED: SuperadminOrgCreated = {
  id: "o1",
  name: "Нур Авто",
  slug: "nur-avto",
  booking_url: "https://autoslot.kz/b/nur-avto",
  bind_token: "tok",
  bind_url: "https://t.me/autoslot_bot?start=tok",
  bind_group_url: "https://t.me/autoslot_bot?startgroup=tok",
};

const ORG_LINKED: SuperadminOrgListItem = {
  id: "o2",
  name: "Астана Сервис",
  slug: "astana-servis",
  phone: "+77172123456",
  address: "Астана, пр. Мангилик Ел, 5",
  city: "Астана",
  timezone: "Asia/Almaty",
  is_active: true,
  telegram_linked: true,
  created_at: "2026-10-05T10:00:00Z",
};
const ORG_WAITING: SuperadminOrgListItem = {
  id: "o3",
  name: "Бишкек Моторс",
  slug: "bishkek-motors",
  phone: "+996555123456",
  address: "Бишкек, ул. Токтогула, 10",
  city: "Бишкек",
  timezone: "Asia/Bishkek",
  is_active: true,
  telegram_linked: false,
  created_at: "2026-10-06T10:00:00Z",
};

const LINKS: SuperadminOrgLinks = {
  name: "Астана Сервис",
  slug: "astana-servis",
  telegram_linked: true,
  booking_url: "https://autoslot.kz/b/astana-servis",
  // GET /links ссылок привязки не отдаёт: токен хранится только хэшем, открытым он виден при выпуске
  bind_url: null,
  bind_group_url: null,
  bind_link_expires_at: null,
};

const FRESH = {
  bind_token: "fresh",
  bind_url: "https://t.me/autoslot_bot?start=fresh",
  bind_group_url: "https://t.me/autoslot_bot?startgroup=fresh",
  expires_at: "2026-10-25T10:00:00Z",
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

type Call = { method: string; path: string; auth: string | null; body?: any };
type Route_ = (call: Call) => Response | undefined;

/** Фиктивный API: маршруты по порядку, первый вернувший Response выигрывает. */
function mockApi(...routes: Route_[]): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const call: Call = {
        method: init?.method ?? "GET",
        path: new URL(String(input), "http://localhost").pathname.replace("/api/v1/superadmin", ""),
        auth: headers.get("authorization"),
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      };
      calls.push(call);
      for (const r of routes) {
        const res = r(call);
        if (res) return res;
      }
      // Список сетей панель запрашивает всегда; для тестов СТО он пуст
      if (call.method === "GET" && call.path === "/companies") return json(200, []);
      return json(500, { detail: `unexpected ${call.method} ${call.path}` });
    }),
  );
  return calls;
}

const listRoute =
  (rows: SuperadminOrgListItem[] = [ORG_LINKED, ORG_WAITING]): Route_ =>
  (c) =>
    c.method === "GET" && c.path === "/organizations" ? json(200, rows) : undefined;

/** Вход — по httpOnly-cookie, которую JS не видит: в тестах «вошли» значит «список отвечает 200». */
function setup(path = "/superadmin") {
  const u = userEvent.setup();
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/superadmin/login" element={<SuperadminLoginPage />} />
        <Route path="/superadmin" element={<SuperadminPage />} />
      </Routes>
    </MemoryRouter>,
  );
  return u;
}

const noContent = () => new Response(null, { status: 204 });
const unauthorized = () => json(401, { detail: "Требуется вход", code: "unauthorized" });

/** Сервер с сессией: до входа всё отвечает 401, POST /auth/login с верным ключом «ставит cookie». */
function sessionApi(opts: { loggedIn?: boolean; key?: string } = {}): Route_ {
  let loggedIn = opts.loggedIn ?? false;
  return (c) => {
    if (c.path === "/auth/login") {
      if (c.body?.key !== (opts.key ?? KEY)) return json(401, { detail: "Неверный ключ", code: "unauthorized" });
      loggedIn = true;
      return noContent();
    }
    if (c.path === "/auth/logout") {
      loggedIn = false;
      return noContent();
    }
    if (!loggedIn) return unauthorized();
    if (c.path === "/auth/session") return noContent();
    return undefined; // остальное — следующим маршрутам
  };
}

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  sessionStorage.clear();
  localStorage.clear();
});

afterEach(() => vi.restoreAllMocks());

describe("slugify", () => {
  it("транслитерирует русские и казахские названия", () => {
    expect(slugify("Нур Авто")).toBe("nur-avto");
    expect(slugify("  Қазақ  Сервис №1 ")).toBe("kazak-servis-1");
    expect(slugify("Щётка & Ёлка")).toBe("schetka-elka");
  });

  it("убирает лишние дефисы и ограничивает длину", () => {
    expect(slugify("--Auto -- Plus--")).toBe("auto-plus");
    const long = slugify("а".repeat(200));
    expect(long.length).toBeLessThanOrEqual(SLUG_MAX);
    expect(SLUG_MAX).toBe(40);
    expect(isValidSlug(long)).toBe(true);
  });

  it("isValidSlug совпадает с правилами backend", () => {
    expect(isValidSlug("nur-avto")).toBe(true);
    for (const bad of ["ab", "-lead", "trail-", "double--dash", "Upper", "кириллица", "has space", "a".repeat(41)]) {
      expect(isValidSlug(bad)).toBe(false);
    }
    expect(isValidSlug("a".repeat(40))).toBe(true);
  });

  it("зарезервированные имена совпадают со списком backend", () => {
    for (const name of ["admin", "superadmin", "api", "auth", "public", "health", "static", "b", "t", "login", "assets"]) {
      expect(isReservedSlug(name)).toBe(true);
    }
    expect(isReservedSlug("admin-service")).toBe(false);
  });
});

describe("шаблон сообщения владельцу", () => {
  it("содержит ссылки и шаги, а без ссылок привязки — только виджет", () => {
    const text = ownerMessage(CREATED);
    expect(text).toContain("«Нур Авто»");
    for (const url of [CREATED.booking_url, CREATED.bind_group_url!, CREATED.bind_url!]) expect(text).toContain(url);
    expect(text).toContain("/login");

    const bare = ownerMessage({ ...CREATED, bind_url: null, bind_group_url: null });
    expect(bare).toContain(CREATED.booking_url);
    expect(bare).not.toContain("t.me");
  });

  it("wa.me-ссылка: только цифры номера и закодированный текст", () => {
    const url = whatsappLink("+77011234567", "Привет & пока");
    expect(url).toBe(`https://wa.me/77011234567?text=${encodeURIComponent("Привет & пока")}`);
  });
});

describe("вход суперадмина", () => {
  it("без сессии /superadmin уводит на страницу входа; поле — пароль для менеджера паролей", async () => {
    const calls = mockApi(sessionApi(), listRoute());
    setup();

    const field = await screen.findByLabelText("Ключ суперадмина");
    expect(field).toHaveAttribute("type", "password");
    expect(field).toHaveAttribute("autocomplete", "current-password");
    expect(field).toHaveAttribute("name", "password");
    expect(document.querySelector('input[autocomplete="username"]')).toHaveValue("superadmin");
    expect(screen.getByRole("button", { name: "Войти" })).toBeDisabled(); // пустой ключ не отправляем
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(calls[0]).toMatchObject({ method: "GET", path: "/organizations" });
  });

  it("ключ уходит один раз в POST /auth/login; дальше запросы без Authorization, в хранилищах пусто", async () => {
    const calls = mockApi(sessionApi(), listRoute());
    const u = setup();

    await u.type(await screen.findByLabelText("Ключ суперадмина"), ` ${KEY} `);
    expect(calls.filter((c) => c.path === "/auth/login")).toHaveLength(0); // на каждый символ запросов нет
    await u.click(screen.getByRole("button", { name: "Войти" }));

    await screen.findByRole("table");
    const login = calls.filter((c) => c.path === "/auth/login");
    expect(login).toHaveLength(1);
    expect(login[0]).toMatchObject({ method: "POST", body: { key: KEY } });
    expect(calls.every((c) => c.auth === null)).toBe(true);
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.length).toBe(0);
    expect(screen.queryByLabelText("Ключ суперадмина")).not.toBeInTheDocument(); // в панели поля ключа больше нет
  });

  it("форма отправляется клавишей Enter", async () => {
    mockApi(sessionApi(), listRoute());
    const u = setup();
    await u.type(await screen.findByLabelText("Ключ суперадмина"), `${KEY}{Enter}`);
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("неверный ключ: понятная ошибка, остаёмся на странице входа", async () => {
    mockApi(sessionApi(), listRoute());
    const u = setup();
    await u.type(await screen.findByLabelText("Ключ суперадмина"), "wrong-key");
    await u.click(screen.getByRole("button", { name: "Войти" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Неверный ключ");
    expect(screen.getByLabelText("Ключ суперадмина")).toHaveValue("wrong-key");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("ключ можно показать и снова скрыть", async () => {
    mockApi(sessionApi());
    const u = setup("/superadmin/login");
    const field = await screen.findByLabelText("Ключ суперадмина");
    await u.click(screen.getByRole("button", { name: "Показать ключ" }));
    expect(field).toHaveAttribute("type", "text");
    await u.click(screen.getByRole("button", { name: "Скрыть ключ" }));
    expect(field).toHaveAttribute("type", "password");
  });

  it("сервер без SUPERADMIN_API_KEY (404): страница входа объясняет, что вход выключен", async () => {
    mockApi(() => json(404, { detail: "Not Found" }));
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent(/Вход суперадмина выключен.*SUPERADMIN_API_KEY/);
    expect(screen.getByLabelText("Ключ суперадмина")).toBeInTheDocument();
  });

  it("429 на входе говорит, сколько подождать", async () => {
    mockApi(
      (c) => (c.path === "/auth/login" ? json(429, { detail: "x", code: "rate_limited" }, { "retry-after": "42" }) : undefined),
      sessionApi(),
    );
    const u = setup("/superadmin/login");
    await u.type(await screen.findByLabelText("Ключ суперадмина"), KEY);
    await u.click(screen.getByRole("button", { name: "Войти" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Повторите через 42 с");
  });

  it("с живой сессией страница входа сразу ведёт в панель", async () => {
    mockApi(sessionApi({ loggedIn: true }), listRoute());
    setup("/superadmin/login");
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("«Выйти» стирает сессию на сервере и возвращает на вход", async () => {
    const calls = mockApi(sessionApi({ loggedIn: true }), listRoute());
    const u = setup();
    await screen.findByRole("table");

    await u.click(screen.getByRole("button", { name: "Выйти" }));

    expect(await screen.findByLabelText("Ключ суперадмина")).toHaveValue("");
    expect(calls.some((c) => c.method === "POST" && c.path === "/auth/logout")).toBe(true);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("сессия кончилась посреди работы (401 на действии) — уводит на вход", async () => {
    // список сетей отвечает, а на действие (вход в панель) сессия уже кончилась
    mockApi(listRoute(), (c) => (c.path === "/companies" ? json(200, []) : unauthorized()));
    vi.spyOn(window, "open").mockReturnValue(null);
    const u = setup();
    await screen.findByRole("table");

    await u.click(screen.getByRole("button", { name: "Войти в панель: Астана Сервис" }));

    expect(await screen.findByLabelText("Ключ суперадмина")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("сбой сети при загрузке списка: ошибка и «Повторить», на вход не уводит", async () => {
    let fail = true;
    mockApi((c) => (c.path === "/organizations" && fail ? json(500, { detail: "Сервер недоступен" }) : undefined), listRoute());
    const u = setup();
    expect(await screen.findByRole("alert")).toHaveTextContent("Сервер недоступен");
    expect(screen.queryByLabelText("Ключ суперадмина")).not.toBeInTheDocument();

    fail = false;
    await u.click(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("в dev есть вход с dev-ключом, в production-сборке его нет", async () => {
    const calls = mockApi(sessionApi({ key: DEV_KEY }), listRoute());
    const u = setup("/superadmin/login");
    expect(await screen.findByText(DEV_KEY)).toBeInTheDocument();

    await u.click(screen.getByRole("button", { name: "Войти с dev-ключом" }));
    await screen.findByRole("table");
    expect(calls.find((c) => c.path === "/auth/login")?.body).toEqual({ key: DEV_KEY });
  });

  it("в production-сборке подсказки с dev-ключом нет", async () => {
    vi.stubEnv("DEV", false);
    mockApi(sessionApi());
    setup("/superadmin/login");
    await screen.findByLabelText("Ключ суперадмина");
    expect(screen.queryByText(DEV_KEY)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Войти с dev-ключом" })).not.toBeInTheDocument();
  });
});

describe("таблица «Все СТО»", () => {
  it("показывает название, slug, телефон, город и статус Telegram, считает ожидающих", async () => {
    mockApi(listRoute());
    setup();

    const table = await screen.findByRole("table");
    const rows = within(table).getAllByRole("row").slice(1); // без шапки
    expect(rows).toHaveLength(2);

    const linked = within(rows[0]);
    expect(linked.getByText("Астана Сервис")).toBeInTheDocument();
    expect(linked.getByText("astana-servis")).toBeInTheDocument();
    expect(linked.getByText("+7 717 212 34 56")).toBeInTheDocument();
    expect(linked.getByText("Астана")).toBeInTheDocument();
    expect(linked.getByText("Привязано")).toBeInTheDocument();

    const waiting = within(rows[1]);
    expect(waiting.getByText("+996 555 123 456")).toBeInTheDocument();
    expect(waiting.getByText("Ожидает привязки")).toBeInTheDocument();

    expect(screen.getByText(/Всего СТО:/)).toHaveTextContent("Всего СТО: 2 · ожидают привязки: 1");
  });

  it("поиск по названию, slug, городу и телефону; пустой результат объяснён", async () => {
    mockApi(listRoute());
    const u = setup();
    await screen.findByRole("table");
    const search = screen.getByLabelText("Поиск по СТО");

    await u.type(search, "бишкек");
    expect(screen.queryByText("Астана Сервис")).not.toBeInTheDocument();
    expect(screen.getByText("Бишкек Моторс")).toBeInTheDocument();

    await u.clear(search);
    await u.type(search, "astana-s");
    expect(screen.getByText("Астана Сервис")).toBeInTheDocument();
    expect(screen.queryByText("Бишкек Моторс")).not.toBeInTheDocument();

    await u.clear(search);
    await u.type(search, "555 123");
    expect(screen.getByText("Бишкек Моторс")).toBeInTheDocument();
    expect(screen.queryByText("Астана Сервис")).not.toBeInTheDocument();

    await u.clear(search);
    await u.type(search, "нет такого");
    expect(screen.getByText(/Ничего не найдено/)).toBeInTheDocument();
  });

  it("пустой список — подсказка создать первое СТО", async () => {
    mockApi(listRoute([]));
    setup();
    expect(await screen.findByText(/Пока нет ни одного СТО/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Новое СТО" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Поиск по СТО")).not.toBeInTheDocument();
  });
});

describe("«Войти в панель»", () => {
  const fakeTab = () => ({
    opener: {} as unknown,
    document: { title: "", body: { textContent: "" } },
    location: { href: "" },
    close: vi.fn(),
  });
  const loginRoute: Route_ = (c) =>
    c.method === "POST" && c.path === "/organizations/astana-servis/login-link"
      ? json(200, { login_url: "https://autoslot.kz/admin/auth?token=abc", expires_in_minutes: 10 })
      : undefined;

  it("открывает вкладку сразу по клику и направляет её на одноразовую ссылку", async () => {
    const calls = mockApi(listRoute(), loginRoute);
    const tab = fakeTab();
    const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    const u = setup();
    await screen.findByRole("table");

    await u.click(screen.getByRole("button", { name: "Войти в панель: Астана Сервис" }));

    await waitFor(() => expect(tab.location.href).toBe("https://autoslot.kz/admin/auth?token=abc"));
    expect(open).toHaveBeenCalledWith("", "_blank");
    expect(tab.opener).toBeNull();
    expect(calls.at(-1)).toMatchObject({ method: "POST", auth: null }); // ключ в заголовках не ходит: вход по cookie
    expect(tab.close).not.toHaveBeenCalled();
  });

  it("для СТО без привязки кнопка недоступна и объясняет почему", async () => {
    const calls = mockApi(listRoute(), loginRoute);
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const u = setup();
    await screen.findByRole("table");

    const btn = screen.getByRole("button", { name: "Войти в панель: Бишкек Моторс" });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("title", expect.stringContaining("после привязки Telegram"));
    await u.click(btn);
    expect(open).not.toHaveBeenCalled();
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("если браузер заблокировал вкладку — показывает ссылку для ручного открытия", async () => {
    mockApi(listRoute(), loginRoute);
    vi.spyOn(window, "open").mockReturnValue(null);
    const u = setup();
    await screen.findByRole("table");

    await u.click(screen.getByRole("button", { name: "Войти в панель: Астана Сервис" }));

    const link = await screen.findByRole("link", { name: "Открыть панель" });
    expect(link).toHaveAttribute("href", "https://autoslot.kz/admin/auth?token=abc");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
  });

  it("ошибка API закрывает пустую вкладку и показывает причину", async () => {
    mockApi(listRoute(), (c) =>
      c.path.endsWith("/login-link") ? json(409, { detail: "СТО ещё не привязало Telegram", code: "conflict" }) : undefined,
    );
    const tab = fakeTab();
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    const u = setup();
    await screen.findByRole("table");

    await u.click(screen.getByRole("button", { name: "Войти в панель: Астана Сервис" }));

    expect(await screen.findByText(/Астана Сервис: СТО ещё не привязало Telegram/)).toBeInTheDocument();
    expect(tab.close).toHaveBeenCalled();
    expect(tab.location.href).toBe("");
  });
});

describe("«Ссылки привязки»", () => {
  const linksRoute: Route_ = (c) =>
    c.method === "GET" && c.path === "/organizations/astana-servis/links" ? json(200, LINKS) : undefined;

  const issueRoute: Route_ = (c) =>
    c.method === "POST" && c.path === "/organizations/o2/bind-token" ? json(200, FRESH) : undefined;

  it("запрашивает ссылки при открытии: ссылка бота скрыта, пока не выпущена новая", async () => {
    const calls = mockApi(listRoute(), linksRoute);
    const u = setup();
    await screen.findByRole("table");
    expect(calls.some((c) => c.path.endsWith("/links"))).toBe(false); // в списке токенов нет, ссылок не грузим заранее

    await pickAction(u, "Астана Сервис", "Ссылки привязки: Астана Сервис");

    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText(LINKS.booking_url);
    expect(calls.at(-1)).toMatchObject({ method: "GET", path: "/organizations/astana-servis/links", auth: null });
    expect(within(dialog).getByText(/показываются один раз/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/t\.me/)).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Новая ссылка" })).toBeInTheDocument();
  });

  it("«Новая ссылка»: POST bind-token, ссылки показаны один раз, сообщение и WhatsApp на номер СТО", async () => {
    const calls = mockApi(listRoute(), linksRoute, issueRoute);
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const u = setup();
    await screen.findByRole("table");
    expect(calls.some((c) => c.path.endsWith("/links"))).toBe(false); // в списке токенов нет, ссылок не грузим заранее

    await pickAction(u, "Астана Сервис", "Ссылки привязки: Астана Сервис");

    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText(LINKS.booking_url);
    await u.click(within(dialog).getByRole("button", { name: "Новая ссылка" }));

    await within(dialog).findByText(FRESH.bind_group_url);
    expect(calls.at(-1)).toMatchObject({ method: "POST", path: "/organizations/o2/bind-token" });
    for (const url of [LINKS.booking_url, FRESH.bind_url]) expect(within(dialog).getByText(url)).toBeInTheDocument();
    expect(within(dialog).getByText(/показаны один раз/)).toBeInTheDocument();

    const copies = within(dialog).getAllByRole("button", { name: "Копировать" });
    expect(copies).toHaveLength(3);
    await u.click(copies[0]);
    expect(writeText).toHaveBeenLastCalledWith(LINKS.booking_url);

    const fresh = { ...LINKS, bind_url: FRESH.bind_url, bind_group_url: FRESH.bind_group_url };
    await u.click(within(dialog).getByRole("button", { name: "Копировать сообщение" }));
    expect(writeText).toHaveBeenLastCalledWith(ownerMessage(fresh));

    expect(within(dialog).getByRole("link", { name: "Открыть в WhatsApp" })).toHaveAttribute(
      "href",
      whatsappLink("+77172123456", ownerMessage(fresh)),
    );
  });

  it("действующая выпущенная ссылка: показан срок, но не сама ссылка", async () => {
    mockApi(listRoute(), (c) =>
      c.path.endsWith("/links") ? json(200, { ...LINKS, bind_link_expires_at: "2026-10-25T10:00:00Z" }) : undefined,
    );
    const u = setup();
    await screen.findByRole("table");
    await pickAction(u, "Астана Сервис", "Ссылки привязки: Астана Сервис");

    expect(await screen.findByText(/Выпущенная ранее ссылка действует до/)).toBeInTheDocument();
  });

  it("сбой выпуска ссылки: ошибка показана, ссылок нет", async () => {
    mockApi(listRoute(), linksRoute, (c) =>
      c.method === "POST" && c.path.endsWith("/bind-token") ? json(500, { detail: "Сервер недоступен" }) : undefined,
    );
    const u = setup();
    await screen.findByRole("table");
    await pickAction(u, "Астана Сервис", "Ссылки привязки: Астана Сервис");
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText(LINKS.booking_url);

    await u.click(within(dialog).getByRole("button", { name: "Новая ссылка" }));

    expect(await within(dialog).findByText("Сервер недоступен")).toBeInTheDocument();
    expect(within(dialog).queryByText(/t\.me/)).not.toBeInTheDocument();
  });

  it("у уже привязанного СТО есть предупреждение, у ожидающего — нет", async () => {
    mockApi(listRoute(), linksRoute, (c) =>
      c.path === "/organizations/bishkek-motors/links"
        ? json(200, { ...LINKS, name: "Бишкек Моторс", slug: "bishkek-motors", telegram_linked: false })
        : undefined,
    );
    const u = setup();
    await screen.findByRole("table");

    await pickAction(u, "Астана Сервис", "Ссылки привязки: Астана Сервис");
    expect(await screen.findByText(/уже привязано к Telegram/)).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Закрыть" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await pickAction(u, "Бишкек Моторс", "Ссылки привязки: Бишкек Моторс");
    await screen.findByText(LINKS.booking_url);
    expect(screen.queryByText(/уже привязано к Telegram/)).not.toBeInTheDocument();
  });

  it("без имени бота на сервере после выпуска вместо ссылок привязки — пояснение", async () => {
    mockApi(listRoute(), linksRoute, (c) =>
      c.method === "POST" ? json(200, { ...FRESH, bind_url: null, bind_group_url: null }) : undefined,
    );
    const u = setup();
    await screen.findByRole("table");
    await pickAction(u, "Астана Сервис", "Ссылки привязки: Астана Сервис");

    await screen.findByText(LINKS.booking_url);
    await u.click(screen.getByRole("button", { name: "Новая ссылка" }));
    expect(await screen.findAllByText(/TELEGRAM_BOT_USERNAME/)).toHaveLength(2);
  });

  it("сбой загрузки ссылок: ошибка и «Повторить»", async () => {
    let attempts = 0;
    mockApi(listRoute(), (c) => {
      if (!c.path.endsWith("/links")) return undefined;
      return ++attempts === 1 ? json(500, { detail: "Сервер недоступен" }) : json(200, LINKS);
    });
    const u = setup();
    await screen.findByRole("table");
    await pickAction(u, "Астана Сервис", "Ссылки привязки: Астана Сервис");

    expect(await screen.findByText("Сервер недоступен")).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByText(LINKS.booking_url)).toBeInTheDocument();
  });
});

describe("«Новое СТО»", () => {
  type User = ReturnType<typeof userEvent.setup>;

  async function openAndFill(u: User) {
    await u.click(await screen.findByRole("button", { name: "Новое СТО" }));
    await u.type(screen.getByLabelText("Название СТО"), "Нур Авто");
    await u.type(screen.getByLabelText("Телефон"), "7011234567");
    await u.type(screen.getByLabelText("Адрес"), "Алматы, ул. Абая, 1");
    await u.type(screen.getByLabelText("Город"), "Алматы");
  }
  const submit = (u: User) => u.click(screen.getByRole("button", { name: "Создать СТО" }));

  it("slug подставляется из названия, пока его не правили руками", async () => {
    mockApi(listRoute([]));
    const u = setup();
    await u.click(await screen.findByRole("button", { name: "Новое СТО" }));

    await u.type(screen.getByLabelText("Название СТО"), "Нур Авто");
    expect(screen.getByLabelText("Slug (url-имя)")).toHaveValue("nur-avto");
    await u.clear(screen.getByLabelText("Slug (url-имя)"));
    await u.type(screen.getByLabelText("Slug (url-имя)"), "my-sto");
    await u.type(screen.getByLabelText("Название СТО"), " Плюс");
    expect(screen.getByLabelText("Slug (url-имя)")).toHaveValue("my-sto");
  });

  it("валюта и пояс подставляются по стране телефона, пока их не выбрали руками", async () => {
    const calls = mockApi(listRoute([]), (c) => (c.method === "POST" ? json(201, CREATED) : undefined));
    const u = setup();
    await u.click(await screen.findByRole("button", { name: "Новое СТО" }));
    expect(screen.getByLabelText("Валюта цен")).toHaveValue("KZT");
    expect(screen.getByLabelText("Часовой пояс")).toHaveValue("Asia/Almaty");

    const country = screen.getByLabelText("Код страны");
    await u.selectOptions(country, "by");
    expect(screen.getByLabelText("Валюта цен")).toHaveValue("BYN");
    expect(screen.getByLabelText("Часовой пояс")).toHaveValue("Europe/Minsk");
    await u.selectOptions(country, "ge");
    expect(screen.getByLabelText("Валюта цен")).toHaveValue("GEL");
    expect(screen.getByLabelText("Часовой пояс")).toHaveValue("Asia/Tbilisi");

    // ручной выбор валюты больше не перезаписывается, пояс продолжает следовать за страной
    await u.selectOptions(screen.getByLabelText("Валюта цен"), "USD");
    await u.selectOptions(country, "am");
    expect(screen.getByLabelText("Валюта цен")).toHaveValue("USD");
    expect(screen.getByLabelText("Часовой пояс")).toHaveValue("Asia/Yerevan");

    await u.type(screen.getByLabelText("Название СТО"), "Ереван Авто");
    await u.type(screen.getByLabelText("Телефон"), "77123456");
    await u.type(screen.getByLabelText("Адрес"), "Ереван, ул. Абовяна, 1");
    await u.type(screen.getByLabelText("Город"), "Ереван");
    await submit(u);
    await screen.findByRole("dialog", { name: /создано/ });
    expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({
      phone: "+37477123456",
      currency: "USD",
      timezone: "Asia/Yerevan",
    });
  });

  it("пустая форма не уходит на сервер и подсвечивает поля", async () => {
    const calls = mockApi(listRoute([]));
    const u = setup();
    await u.click(await screen.findByRole("button", { name: "Новое СТО" }));
    await submit(u);

    expect(screen.getByText("Название — минимум 2 символа")).toBeInTheDocument();
    expect(screen.getByText("Укажите адрес")).toBeInTheDocument();
    expect(screen.getByText("Укажите город")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("создание: E.164 уходит на сервер, открывается окно со ссылками без лишнего запроса, список обновляется", async () => {
    let created = false;
    const calls = mockApi(
      (c) => (c.method === "GET" && c.path === "/organizations" ? json(200, created ? [ORG_WAITING] : []) : undefined),
      (c) => {
        if (c.method !== "POST" || c.path !== "/organizations") return undefined;
        created = true;
        return json(201, CREATED);
      },
    );
    const u = setup();
    await openAndFill(u);
    await submit(u);

    const dialog = await screen.findByRole("dialog", { name: "СТО «Нур Авто» создано" });
    for (const url of [CREATED.booking_url, CREATED.bind_url!, CREATED.bind_group_url!]) {
      expect(within(dialog).getByText(url)).toBeInTheDocument();
    }
    const post = calls.find((c) => c.method === "POST")!;
    expect(post).toMatchObject({
      path: "/organizations",
      auth: null,
      body: { name: "Нур Авто", slug: "nur-avto", phone: "+77011234567", address: "Алматы, ул. Абая, 1", city: "Алматы" },
    });
    expect(calls.some((c) => c.path.endsWith("/links"))).toBe(false);
    await waitFor(() => expect(calls.filter((c) => c.method === "GET" && c.path === "/organizations")).toHaveLength(2)); // список перезагружен
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("409 — подсказка у поля slug, форма остаётся заполненной", async () => {
    mockApi(listRoute([]), (c) =>
      c.method === "POST" ? json(409, { detail: "СТО с таким slug уже существует", code: "conflict" }) : undefined,
    );
    const u = setup();
    await openAndFill(u);
    await submit(u);

    expect(await screen.findByText("Такой slug уже занят — выберите другой")).toBeInTheDocument();
    expect(screen.getByLabelText("Название СТО")).toHaveValue("Нур Авто");
    expect(screen.getByRole("button", { name: "Создать СТО" })).toBeEnabled();
  });

  it("422 с сервера раскладывается по полям", async () => {
    mockApi(listRoute([]), (c) =>
      c.method === "POST"
        ? json(422, { detail: [{ loc: ["body", "address"], msg: "String should have at least 3 characters" }] })
        : undefined,
    );
    const u = setup();
    await openAndFill(u);
    await submit(u);
    expect(await screen.findByText("String should have at least 3 characters")).toBeInTheDocument();
  });
});

describe("«Редактировать СТО»", () => {
  type User = ReturnType<typeof userEvent.setup>;

  const updated = (over: Partial<SuperadminOrgUpdated> = {}): SuperadminOrgUpdated => ({
    ...ORG_LINKED,
    ...over,
    booking_url: `https://autoslot.kz/b/${over.slug ?? ORG_LINKED.slug}`,
  });

  /** Список + PATCH, который «сохраняет» изменения; повторный GET отдаёт уже обновлённые строки. */
  function editApi(respond: (c: Call) => Response) {
    let rows = [ORG_LINKED, ORG_WAITING];
    return mockApi(
      (c) => (c.method === "GET" && c.path === "/organizations" ? json(200, rows) : undefined),
      (c) => {
        if (c.method !== "PATCH" || c.path !== "/organizations/o2") return undefined;
        const res = respond(c);
        if (res.ok) rows = [{ ...ORG_LINKED, ...c.body }, ORG_WAITING];
        return res;
      },
      (c) =>
        c.method === "GET" && c.path === "/organizations/denso-service/links"
          ? json(200, {
              ...LINKS,
              name: "Denso Service",
              slug: "denso-service",
              booking_url: "https://autoslot.kz/b/denso-service",
            })
          : undefined,
    );
  }

  async function openEdit(u: User, name = "Астана Сервис") {
    await screen.findByRole("table");
    await u.click(screen.getByRole("button", { name: `Редактировать: ${name}` }));
    return screen.findByRole("dialog", { name: `Редактировать: ${name}` });
  }
  const save = (u: User) => u.click(screen.getByRole("button", { name: "Сохранить" }));
  const patchCalls = (calls: Call[]) => calls.filter((c) => c.method === "PATCH");

  it("у каждой строки есть «Редактировать»; окно открывается с текущими значениями и предупреждением", async () => {
    mockApi(listRoute());
    const u = setup();
    await screen.findByRole("table");
    expect(screen.getAllByRole("button", { name: /^Редактировать:/ })).toHaveLength(2);

    const dialog = await openEdit(u);

    expect(within(dialog).getByLabelText("Название СТО")).toHaveValue("Астана Сервис");
    expect(within(dialog).getByLabelText("Slug (url-имя)")).toHaveValue("astana-servis");
    expect(within(dialog).getByLabelText("Адрес")).toHaveValue("Астана, пр. Мангилик Ел, 5");
    expect(within(dialog).getByLabelText("Часовой пояс")).toHaveValue("Asia/Almaty");
    expect(within(dialog).getByRole("checkbox", { name: /СТО активно/ })).toBeChecked();
    expect(within(dialog).getByRole("note")).toHaveTextContent(
      "Внимание: смена адреса ссылки сделает старые ссылки в 2ГИС/Instagram недействительными",
    );
  });

  it("смена только названия: уходит одно поле, slug остаётся прежним, таблица обновляется", async () => {
    const calls = editApi(() => json(200, updated({ name: "Денсо Сервис" })));
    const u = setup();
    const dialog = await openEdit(u);

    const name = within(dialog).getByLabelText("Название СТО");
    await u.clear(name);
    await u.type(name, "Денсо Сервис");
    expect(within(dialog).getByLabelText("Slug (url-имя)")).toHaveValue("astana-servis"); // за названием не следует
    await save(u);

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(patchCalls(calls)).toHaveLength(1);
    expect(patchCalls(calls)[0]).toMatchObject({ path: "/organizations/o2", auth: null, body: { name: "Денсо Сервис" } });
    expect(await screen.findByText("Денсо Сервис")).toBeInTheDocument();
    expect(screen.queryByText("Астана Сервис")).not.toBeInTheDocument();
    expect(screen.getByText("astana-servis")).toBeInTheDocument();
  });

  it("смена slug: таблица обновляется, а «Ссылки» сразу открываются с новым /b/<slug>", async () => {
    const calls = editApi(() => json(200, updated({ name: "Denso Service", slug: "denso-service" })));
    const u = setup();
    const dialog = await openEdit(u);

    const name = within(dialog).getByLabelText("Название СТО");
    await u.clear(name);
    await u.type(name, "Denso Service");
    const slug = within(dialog).getByLabelText("Slug (url-имя)");
    await u.clear(slug);
    await u.type(slug, "denso-service");
    await save(u);

    const links = await screen.findByRole("dialog", { name: "Адрес обновлён: Denso Service" });
    expect(await within(links).findByText("https://autoslot.kz/b/denso-service")).toBeInTheDocument();
    expect(patchCalls(calls)[0].body).toEqual({ name: "Denso Service", slug: "denso-service" });
    expect(calls.some((c) => c.method === "GET" && c.path === "/organizations/denso-service/links")).toBe(true);
    expect(calls.some((c) => c.path === "/organizations/astana-servis/links")).toBe(false); // старый адрес не используется

    await u.click(within(links).getByRole("button", { name: "Закрыть" }));
    expect(await screen.findByText("denso-service")).toBeInTheDocument();
    expect(screen.queryByText("astana-servis")).not.toBeInTheDocument();
  });

  it("«Сгенерировать из названия» подставляет slug, который можно поправить вручную", async () => {
    mockApi(listRoute());
    const u = setup();
    const dialog = await openEdit(u);
    const name = within(dialog).getByLabelText("Название СТО");
    await u.clear(name);
    await u.type(name, "Нур Авто");

    await u.click(within(dialog).getByRole("button", { name: "Сгенерировать из названия" }));
    const slug = within(dialog).getByLabelText("Slug (url-имя)");
    expect(slug).toHaveValue("nur-avto");

    await u.type(slug, "-2");
    expect(slug).toHaveValue("nur-avto-2");
    expect(within(dialog).getByText("/b/nur-avto-2")).toBeInTheDocument();
  });

  it("409 slug_already_exists: ошибка под полем slug, окно и введённое остаются", async () => {
    const calls = editApi(() => json(409, { detail: "Такой адрес уже занят другим СТО", code: "slug_already_exists" }));
    const u = setup();
    const dialog = await openEdit(u);
    const slug = within(dialog).getByLabelText("Slug (url-имя)");
    await u.clear(slug);
    await u.type(slug, "bishkek-motors");
    await save(u);

    expect(await within(dialog).findByText("Такой адрес уже занят другим СТО — выберите другой")).toBeInTheDocument();
    expect(slug).toHaveAttribute("aria-invalid", "true");
    expect(slug).toHaveValue("bishkek-motors");
    expect(screen.getByRole("dialog", { name: "Редактировать: Астана Сервис" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Сохранить" })).toBeEnabled();
    expect(patchCalls(calls)).toHaveLength(1);
  });

  it("422 reserved_slug с сервера подсвечивает slug", async () => {
    editApi(() => json(422, { detail: "Адрес «assets2» зарезервирован", code: "reserved_slug" }));
    const u = setup();
    const dialog = await openEdit(u);
    const slug = within(dialog).getByLabelText("Slug (url-имя)");
    await u.clear(slug);
    await u.type(slug, "assets2");
    await save(u);

    expect(await within(dialog).findByText("Адрес «assets2» зарезервирован")).toBeInTheDocument();
    expect(slug).toHaveAttribute("aria-invalid", "true");
  });

  it("422 с полями раскладывается по полям формы", async () => {
    editApi(() =>
      json(422, { detail: [{ loc: ["body", "slug"], msg: "Value error, slug: латиница a-z, цифры и дефисы" }] }),
    );
    const u = setup();
    const dialog = await openEdit(u);
    const slug = within(dialog).getByLabelText("Slug (url-имя)");
    await u.clear(slug);
    await u.type(slug, "valid-slug");
    await save(u);

    expect(await within(dialog).findByText("slug: латиница a-z, цифры и дефисы")).toBeInTheDocument();
    expect(slug).toHaveAttribute("aria-invalid", "true");
  });

  it("зарезервированное и невалидное имя ловятся до запроса", async () => {
    const calls = editApi(() => json(200, updated()));
    const u = setup();
    const dialog = await openEdit(u);
    const slug = within(dialog).getByLabelText("Slug (url-имя)");

    await u.clear(slug);
    await u.type(slug, "admin");
    await save(u);
    expect(within(dialog).getByText(/зарезервирован для служебных страниц/)).toBeInTheDocument();

    await u.clear(slug);
    await u.type(slug, "ab");
    await save(u);
    expect(within(dialog).getByText(/Только латиница a-z, цифры и дефис между ними, 3–40 символов/)).toBeInTheDocument();

    // ввод приводится к нижнему регистру, пробелы по краям срезаются
    await u.clear(slug);
    await u.type(slug, " Mixed-Case ");
    expect(slug).toHaveValue("mixed-case");

    expect(patchCalls(calls)).toHaveLength(0);
  });

  it("пустое название и адрес подсвечиваются, запрос не уходит", async () => {
    const calls = editApi(() => json(200, updated()));
    const u = setup();
    const dialog = await openEdit(u);
    await u.clear(within(dialog).getByLabelText("Название СТО"));
    await u.clear(within(dialog).getByLabelText("Адрес"));
    await save(u);

    expect(within(dialog).getByText("Название — минимум 2 символа")).toBeInTheDocument();
    expect(within(dialog).getByText("Укажите адрес")).toBeInTheDocument();
    expect(patchCalls(calls)).toHaveLength(0);
  });

  it("без изменений «Сохранить» просто закрывает окно без запроса", async () => {
    const calls = editApi(() => json(200, updated()));
    const u = setup();
    await openEdit(u);

    await save(u);

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(patchCalls(calls)).toHaveLength(0);
  });

  it("пояс уходит как есть, а 409 на смену пояса показывается над кнопкой", async () => {
    const calls = editApi(() =>
      json(409, { detail: "Нельзя сменить часовой пояс: есть активные будущие записи (2)", code: "conflict" }),
    );
    const u = setup();
    const dialog = await openEdit(u);
    await u.selectOptions(within(dialog).getByLabelText("Часовой пояс"), "Asia/Tashkent");
    await save(u);

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("есть активные будущие записи (2)");
    expect(patchCalls(calls)[0].body).toEqual({ timezone: "Asia/Tashkent" });
    expect(screen.queryByRole("dialog", { name: /Адрес обновлён/ })).not.toBeInTheDocument();
  });

  it("отключение СТО: is_active=false уходит на сервер, строка помечена, вход в панель недоступен", async () => {
    const calls = editApi(() => json(200, updated({ is_active: false })));
    const u = setup();
    const dialog = await openEdit(u);
    await u.click(within(dialog).getByRole("checkbox", { name: /СТО активно/ }));
    await save(u);

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(patchCalls(calls)[0].body).toEqual({ is_active: false });
    const row = within(await screen.findByRole("table")).getAllByRole("row")[1];
    expect(within(row).getByText("Отключено")).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Войти в панель: Астана Сервис" })).toBeDisabled();
  });

  it("401 на сохранении уводит на страницу входа", async () => {
    editApi(() => unauthorized());
    const u = setup();
    const dialog = await openEdit(u);
    await u.type(within(dialog).getByLabelText("Адрес"), " 2");
    await save(u);

    expect(await screen.findByLabelText("Ключ суперадмина")).toBeInTheDocument();
  });
});

describe("служебное", () => {
  it("панель и страница входа закрыты от индексации", async () => {
    mockApi(listRoute());
    setup();
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
    await screen.findByRole("table");
    cleanup();

    mockApi(sessionApi());
    setup("/superadmin/login");
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
    await screen.findByLabelText("Ключ суперадмина");
  });
});
