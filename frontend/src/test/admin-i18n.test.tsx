import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/client";
import { LanguageProvider } from "@/components/ui/LanguageProvider";
import i18n from "@/i18n";
import { setToken } from "@/lib/adminSession";
import { getTa } from "@/lib/adminStrings";
import { CURRENCIES, currencyName } from "@/lib/currency";
import { todayInTz } from "@/lib/dates";
import { describeError } from "@/lib/errors";
import { LANGUAGE_KEY } from "@/lib/language";
import { pluralForm } from "@/lib/plural";
import { splitServerErrors, summarizeErrors } from "@/lib/settingsErrors";
import { TIMEZONES, timezoneLabel } from "@/lib/timezones";
import AdminLayout from "@/pages/admin/AdminLayout";
import BookingsPage from "@/pages/admin/BookingsPage";
import LoginPage from "@/pages/admin/LoginPage";
import type { AdminBooking } from "@/types";

/* Этап 2: кабинет СТО (/admin) на казахском. Словарь admin.json, сборка ta, склонения, форматы и сам кабинет. */

type Dict = { [k: string]: string | Dict };
const flatten = (d: Dict, prefix = ""): Record<string, string> =>
  Object.entries(d).reduce<Record<string, string>>((acc, [k, v]) => {
    const key = prefix ? `${prefix}.${k}` : k;
    return typeof v === "string" ? { ...acc, [key]: v } : { ...acc, ...flatten(v, key) };
  }, {});
const placeholders = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();

describe("admin.json: паритет ru и kk", () => {
  const ru = flatten(i18n.getResourceBundle("ru", "admin") as Dict);
  const kk = flatten(i18n.getResourceBundle("kk", "admin") as Dict);

  it("одинаковый набор ключей, нет пустых значений, плейсхолдеры совпадают", () => {
    expect(Object.keys(kk).sort()).toEqual(Object.keys(ru).sort());
    for (const [key, value] of Object.entries(kk)) {
      expect(value.trim(), key).not.toBe("");
      expect(placeholders(value), key).toEqual(placeholders(ru[key]));
    }
  });

  it("казахский не скопирован с русского (кроме названий и одинаковых слов)", () => {
    // Слова, которые в казахском пишутся так же (заимствования и географические названия), и примеры в полях
    const SAME_OK = new Set([
      "login.phone", "invite.phone", "profile.phone", "team.phone", "settings.phone", "quick.phone", "card.phone",
      "profile.link", "profile.title", "settings.profile", "branch.label", "team.branch", "services.archive",
      "bays.add", "quick.bay", "quick.clientTitle", "card.client", "settings.website", "settings.logo", "settings.banner",
      "history.visitsOne", "history.visitsFew", "history.visitsMany", "settings.previewDuration", "settings.brandPalette",
      "bays.namePlaceholder", "schedule.exceptions.reasonPlaceholder",
      "timezones.minsk", "timezones.baku", "timezones.tbilisi", "timezones.yerevan", "timezones.tashkent",
      "timezones.dushanbe", "timezones.ashgabat",
    ]);
    const same = Object.keys(ru).filter((k) => ru[k] === kk[k] && /[а-яё]{3,}/i.test(ru[k]) && !SAME_OK.has(k));
    expect(same).toEqual([]);
  });
});

describe("глоссарий кабинета", () => {
  const ta = getTa("kk");

  it("статусы, действия и разделы", () => {
    expect(ta.status).toEqual({
      pending: "Растауды күтуде",
      confirmed: "Расталды",
      completed: "Аяқталды",
      cancelled: "Бас тартылды",
      rejected: "Қабылданбады",
    });
    expect(ta.nav).toMatchObject({
      bookings: "Жазылулар",
      services: "Қызметтер",
      bays: "Посттар",
      schedule: "Кесте",
      settings: "Баптаулар",
      team: "Қызметкерлер",
    });
    expect(ta.bookings.tabHistory).toBe("Тарих");
    expect(ta.bookings.add).toBe("Жазылу");
    expect(ta.team.dismiss).toBe("Жұмыстан босату");
    expect(ta.team.inactive).toBe("Босатылған");
  });

  it("роли", () => {
    expect(ta.roles).toEqual({ OWNER: "Басшы", MANAGER: "Басқарушы", MASTER: "Шебер" });
  });

  it("часовые пояса и валюты по-казахски; русские названия не тронуты", () => {
    const almaty = TIMEZONES.find((z) => z.value === "Asia/Almaty")!;
    expect(timezoneLabel(almaty, "kk")).toBe("Қазақстан — UTC+5");
    expect(timezoneLabel(TIMEZONES[0], "kk")).toBe("Мәскеу — UTC+3");
    expect(timezoneLabel(almaty, "ru")).toBe(almaty.label);
    for (const z of TIMEZONES) expect(timezoneLabel(z, "ru"), z.value).toBe(z.label);
    for (const c of CURRENCIES) expect(currencyName(c.code, "ru"), c.code).toBe(c.name);
    expect(currencyName("KZT", "kk")).toBe("Қазақстан теңгесі");
  });

  it("шаблоны с подстановками и дни недели", () => {
    expect(ta.team.dismissAsk("Айбек")).toContain("Айбек");
    expect(ta.schedule.days).toHaveLength(7);
    expect(ta.schedule.days[0]).toBe("Дүйсенбі");
    expect(ta.team.perm["bookings:read"].label).toBe("Кестені көру");
    expect(ta.support.banner(null)).not.toContain("{{");
    expect(ta.support.banner("Болат")).toContain("Болат");
  });

  it("русские тексты остались прежними", () => {
    const ru = getTa("ru");
    expect(ru.status.pending).toBe("Ждёт подтверждения");
    expect(ru.login.errors.tooMany(5)).toBe("Слишком много попыток. Повторите через 5 с");
    expect(ru.team.perm["clients:view_phone"].label).toBe("Видеть телефоны клиентов");
    expect(ru.schedule.days[6]).toBe("Воскресенье");
  });
});

describe("склонения", () => {
  it("правило числительных", () => {
    const forms = Object.fromEntries([0, 1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 101, 111].map((n) => [n, pluralForm(n)]));
    expect(forms).toEqual({
      0: "Many", 1: "One", 2: "Few", 4: "Few", 5: "Many", 11: "Many", 12: "Many", 14: "Many",
      21: "One", 22: "Few", 25: "Many", 101: "One", 111: "Many",
    });
  });

  it("ru: «запись / записи / записей», «визит / визита / визитов»", () => {
    const ru = getTa("ru");
    expect([1, 2, 5, 11, 21].map(ru.bookings.summary)).toEqual(["1 запись", "2 записи", "5 записей", "11 записей", "21 запись"]);
    expect([1, 3, 12].map(ru.history.visits)).toEqual(["1 визит", "3 визита", "12 визитов"]);
  });

  it("kk: одна форма", () => {
    const kk = getTa("kk");
    expect([1, 2, 5].map(kk.bookings.summary)).toEqual(["1 жазылу", "2 жазылу", "5 жазылу"]);
    expect(kk.history.visits(7)).toBe("7 визит");
  });
});

describe("ошибки и сообщения вне компонентов", () => {
  it("describeError и ошибки формы настроек по языку интерфейса", async () => {
    expect(describeError(new ApiError(401, "unauthorized", "x"))).toBe("Сессия закончилась. Войдите заново");
    await i18n.changeLanguage("kk");
    expect(describeError(new ApiError(401, "unauthorized", "x"))).toBe("Сессия аяқталды. Қайта кіріңіз");
    expect(describeError(new ApiError(429, "rate", "x", {}, 12))).toBe("Әрекет тым көп. 12 секундтан кейін қайталаңыз");
    expect(describeError(new ApiError(409, "conflict", "Сообщение сервера"))).toBe("Сообщение сервера");
    const split = splitServerErrors({ phone: "bad", slot_step_minutes: "bad" });
    expect(summarizeErrors(split.fields, split.detached)).toBe(
      "Сақталмады. Тексеріңіз: Профиль (Телефон); Жазылуларды растау (Слот қадамы: bad)",
    );
  });
});

/* ── сам кабинет ─────────────────────────────────────────────────────────── */

const TZ = "Asia/Almaty";
const TODAY = todayInTz(TZ);
const BOOKING: AdminBooking = {
  id: "b1",
  status: "pending",
  source: "client_widget",
  start_time: `${TODAY}T10:00:00+05:00`,
  end_time: `${TODAY}T10:30:00+05:00`,
  service: { id: "s1", name: "Замена масла", price: 12000, duration_minutes: 30 },
  work_bay: { id: "bay1", name: "Пост 1" },
  client_name: "Болат",
  client_phone: "+77011234567",
  car_brand_model: "Toyota Camry 70",
  car_plate: "123ABC02",
  comment: null,
  created_at: `${TODAY}T08:00:00+05:00`,
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function mockApi() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), "http://localhost").pathname.replace("/api/v1", "");
      if (path === "/admin/auth/me") return json(200, { id: "o1", name: "Nomad Auto", slug: "nomad-auto", timezone: TZ, currency: "KZT" });
      if (path === "/admin/work-bays") return json(200, [{ id: "bay1", name: "Пост 1", is_active: true, sort_order: 1 }]);
      if (path === "/admin/services")
        return json(200, [{ id: "s1", name: "Замена масла", description: null, price: 12000, duration_minutes: 30, is_active: true }]);
      if (path === "/admin/bookings") return json(200, [BOOKING]);
      return json(404, { detail: `no mock for ${path}` });
    }),
  );
}

const renderAdmin = (path = "/admin") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <LanguageProvider>
        <Routes>
          <Route path="/admin/login" element={<LoginPage />} />
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<BookingsPage />} />
          </Route>
        </Routes>
      </LanguageProvider>
    </MemoryRouter>,
  );

describe("кабинет /admin на казахском", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("экран записей: навигация, статус, действия, склонение и «Бүгін»", async () => {
    localStorage.setItem(LANGUAGE_KEY, "kk");
    setToken("jwt-1");
    mockApi();
    renderAdmin();

    expect(await screen.findByRole("heading", { name: /Бүгін/ })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Бөлімдер" });
    for (const label of ["Жазылулар", "Қызметтер", "Посттар", "Кесте", "Баптаулар"]) {
      expect(within(nav).getByRole("link", { name: label })).toBeInTheDocument();
    }
    expect(await screen.findByText("1 жазылу")).toBeInTheDocument();
    expect(screen.getByText("Растауды күтуде")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Растау" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Жазылу" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Жазылулар режимі" })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("kk");
  });

  it("переключатель в шапке: 36 px, меняет язык, сохраняет выбор и возвращает русский", async () => {
    const user = userEvent.setup();
    setToken("jwt-1");
    mockApi();
    renderAdmin();

    const toKk = await screen.findByRole("button", { name: "Переключить язык на казахский" });
    expect(toKk.className).toContain("size-9");
    expect(await screen.findByText("1 запись")).toBeInTheDocument();

    await user.click(toKk);
    expect(localStorage.getItem(LANGUAGE_KEY)).toBe("kk");
    expect(await screen.findByText("1 жазылу")).toBeInTheDocument();
    expect(screen.getByText("Растауды күтуде")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Тілді орыс тіліне ауыстыру" }));
    expect(localStorage.getItem(LANGUAGE_KEY)).toBe("ru");
    expect(await screen.findByText("1 запись")).toBeInTheDocument();
    expect(screen.getByText("Ждёт подтверждения")).toBeInTheDocument();
  });

  it("страница входа на казахском и с переключателем языка", async () => {
    localStorage.setItem(LANGUAGE_KEY, "kk");
    renderAdmin("/admin/login");
    expect(await screen.findByRole("heading", { name: "Шебер үшін кіру" })).toBeInTheDocument();
    expect(screen.getByLabelText("Құпия сөз")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Кіру" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Тілді орыс тіліне ауыстыру" })).toBeInTheDocument();
  });
});
