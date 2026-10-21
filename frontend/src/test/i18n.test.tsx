import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ClientTopBar } from "@/components/booking/ClientTopBar";
import { Success } from "@/components/booking/Success";
import { LanguageProvider } from "@/components/ui/LanguageProvider";
import i18n from "@/i18n";
import { ApiError } from "@/api/client";
import { localizeApiError } from "@/lib/apiErrors";
import { contactLinks } from "@/lib/contacts";
import { formatMoney } from "@/lib/currency";
import { dayPartLabel, formatDateLong, formatDateRelative, formatDateShort } from "@/lib/dates";
import { formatDuration } from "@/lib/format";
import {
  detectInitialLanguage,
  getPreferredLanguage,
  isLocalizedPath,
  LANGUAGE_KEY,
  languageFromSearch,
  setStoredLanguage,
} from "@/lib/language";
import { phoneErrorFor } from "@/lib/phone";
import Landing from "@/pages/Landing";
import type { BookingPublic } from "@/types";

/* Локализация этапа 1 (ru / kk): словари, выбор языка, переключатели, форматы дат и цен, служебные страницы. */

type Dict = { [k: string]: string | Dict };

const flatten = (d: Dict, prefix = ""): Record<string, string> =>
  Object.entries(d).reduce<Record<string, string>>((acc, [k, v]) => {
    const key = prefix ? `${prefix}.${k}` : k;
    return typeof v === "string" ? { ...acc, [key]: v } : { ...acc, ...flatten(v, key) };
  }, {});

const placeholders = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();

function Probe() {
  const { pathname, search } = useLocation();
  return <p data-testid="loc">{pathname + search}</p>;
}

const renderAt = (path: string, ui: React.ReactNode = <ClientTopBar />) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <LanguageProvider>
        <Probe />
        {ui}
      </LanguageProvider>
    </MemoryRouter>,
  );

describe("словари: паритет ru и kk", () => {
  for (const ns of ["common", "client", "landing"] as const) {
    const ru = flatten(i18n.getResourceBundle("ru", ns) as Dict);
    const kk = flatten(i18n.getResourceBundle("kk", ns) as Dict);

    it(`${ns}: одинаковый набор ключей`, () => {
      expect(Object.keys(kk).sort()).toEqual(Object.keys(ru).sort());
    });

    it(`${ns}: нет пустых значений, плейсхолдеры {{…}} совпадают`, () => {
      for (const [key, value] of Object.entries(kk)) {
        expect(value.trim(), `${ns}:${key}`).not.toBe("");
        expect(placeholders(value), `${ns}:${key}`).toEqual(placeholders(ru[key]));
      }
    });
  }

  it("казахские словари действительно переведены, а не скопированы с русского", () => {
    const ru = flatten(i18n.getResourceBundle("ru", "client") as Dict);
    const kk = flatten(i18n.getResourceBundle("kk", "client") as Dict);
    const PROPER_NAMES = ["fields.name.placeholder"]; // «Болат» одинаково на обоих языках
    const same = Object.keys(ru).filter((k) => ru[k] === kk[k] && /[а-яё]{4,}/i.test(ru[k]) && !PROPER_NAMES.includes(k));
    expect(same).toEqual([]);
  });
});

describe("выбор языка: ?lang= → localStorage → ru", () => {
  it("languageFromSearch принимает только ru и kk", () => {
    expect(languageFromSearch("?lang=kk")).toBe("kk");
    expect(languageFromSearch("?x=1&lang=ru")).toBe("ru");
    expect(languageFromSearch("?lang=en")).toBeNull();
    expect(languageFromSearch("?lang=")).toBeNull();
    expect(languageFromSearch("")).toBeNull();
  });

  it("по умолчанию — русский", () => {
    expect(detectInitialLanguage("/", "")).toBe("ru");
  });

  it("?lang=kk выбирает казахский и запоминает его", () => {
    expect(detectInitialLanguage("/b/demo", "?lang=kk")).toBe("kk");
    expect(localStorage.getItem(LANGUAGE_KEY)).toBe("kk");
    // без параметра берётся сохранённое
    expect(detectInitialLanguage("/b/demo", "")).toBe("kk");
  });

  it("параметр в адресе сильнее сохранённого значения", () => {
    localStorage.setItem(LANGUAGE_KEY, "kk");
    expect(detectInitialLanguage("/", "?lang=ru")).toBe("ru");
    expect(localStorage.getItem(LANGUAGE_KEY)).toBe("ru");
  });

  it("мусор в localStorage и в адресе игнорируется", () => {
    localStorage.setItem(LANGUAGE_KEY, "de");
    expect(detectInitialLanguage("/", "?lang=de")).toBe("ru");
  });

  it("суперадминка и неизвестные адреса всегда на русском, но выбор из адреса сохраняется", () => {
    expect(detectInitialLanguage("/superadmin", "?lang=kk")).toBe("ru");
    expect(localStorage.getItem(LANGUAGE_KEY)).toBe("kk");
    expect(detectInitialLanguage("/superadmin/login", "")).toBe("ru");
    expect(detectInitialLanguage("/nope", "")).toBe("ru");
  });

  it("кабинет СТО, вход, приглашение и сброс пароля локализованы", () => {
    expect(detectInitialLanguage("/admin", "?lang=kk")).toBe("kk");
    expect(detectInitialLanguage("/admin/login", "")).toBe("kk");
    expect(detectInitialLanguage("/invite/accept", "")).toBe("kk");
    expect(detectInitialLanguage("/auth/reset-password", "")).toBe("kk");
  });

  it("локализованные пути: лендинг, запись, талон, витрина сети, документы", () => {
    for (const p of ["/", "/b/demo", "/b/demo/t/abc", "/c/net", "/admin", "/admin/login", "/admin/auth", "/invite/accept", "/auth/reset-password", "/offer", "/privacy", "/consent"])
      expect(isLocalizedPath(p), p).toBe(true);
    for (const p of ["/superadmin", "/superadmin/login", "/administrator", "/nope", "/bx", "/offers", "/privacy/x"]) expect(isLocalizedPath(p), p).toBe(false);
  });

  it("недоступное хранилище не ломает выбор: язык живёт в памяти", () => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error("blocked");
    };
    try {
      expect(() => setStoredLanguage("kk")).not.toThrow();
      expect(getPreferredLanguage()).toBe("kk");
    } finally {
      Storage.prototype.setItem = original;
    }
  });
});

describe("форматы дат, цен и длительности по локали (ru-KZ / kk-KZ)", () => {
  it("русские значения не изменились", () => {
    expect(formatDateLong("2026-10-14", "ru")).toBe("среда, 14 октября");
    expect(formatDateShort("2026-10-14", "ru")).toBe("ср, 14 октября");
    expect(formatDateRelative("2026-10-14", "2026-10-14", "ru")).toBe("Сегодня, 14 октября");
    expect(formatDateRelative("2026-10-15", "2026-10-14", "ru")).toBe("Завтра, 15 октября");
    expect(formatMoney(12000, "KZT")).toBe("12 000 ₸");
    expect(formatDuration(90, "ru")).toBe("1 ч 30 мин");
    expect(dayPartLabel("evening", "ru")).toBe("Вечер");
  });

  it("казахский: даты, «сегодня/завтра», части дня", () => {
    expect(formatDateLong("2026-10-14", "kk")).toContain("қазан");
    expect(formatDateLong("2026-10-14", "kk")).toContain("сәрсенбі");
    expect(formatDateRelative("2026-10-14", "2026-10-14", "kk")).toMatch(/^Бүгін, 14 қазан$/);
    expect(formatDateRelative("2026-10-15", "2026-10-14", "kk")).toMatch(/^Ертең, 15 қазан$/);
    expect(dayPartLabel("morning", "kk")).toBe("Таңертең");
  });

  it("казахский: цена и длительность", () => {
    expect(formatMoney(12000, "KZT")).toBe("12 000 ₸");
    expect(formatDuration(30, "kk")).toBe("30 мин");
    expect(formatDuration(60, "kk")).toBe("1 сағ");
    expect(formatDuration(90, "kk")).toBe("1 сағ 30 мин");
  });

  it("форматтеры без явного языка берут текущий язык интерфейса", async () => {
    await act(async () => {
      await i18n.changeLanguage("kk");
    });
    expect(formatDuration(30)).toBe("30 мин");
    expect(formatDateRelative("2026-10-14", "2026-10-14")).toBe("Бүгін, 14 қазан");
    expect(phoneErrorFor("kg")).toBe("Телефон нөмірінің 9 цифрын енгізіңіз, мысалы: 555 123 456");
    expect(contactLinks({ phone: "+77011234567" }, "СТО")[0].label).toBe("СТО нөміріне қоңырау шалу");
  });

  it("ошибки API: свои тексты клиента переводятся, ответ сервера остаётся как есть", async () => {
    await act(async () => {
      await i18n.changeLanguage("kk");
    });
    expect(localizeApiError(new ApiError(0, "network", "Нет связи с сервером. Проверьте интернет и повторите"))).toBe(
      "Сервермен байланыс жоқ. Интернетті тексеріп, қайталаңыз",
    );
    expect(localizeApiError(new ApiError(422, "validation", "Проверьте заполненные поля"))).toBe(
      "Толтырылған өрістерді тексеріңіз",
    );
    expect(localizeApiError(new ApiError(409, "conflict", "Слот занят сервером"))).toBe("Слот занят сервером");
  });
});

describe("переключатель языка и провайдер", () => {
  it("ClientTopBar: сегментный RU | ҚАЗ меняет язык, <html lang> и localStorage", async () => {
    const user = userEvent.setup();
    renderAt("/b/demo");

    const group = screen.getByRole("group", { name: "Язык интерфейса" });
    const ru = within(group).getByRole("button", { name: "Русский" });
    const kk = within(group).getByRole("button", { name: "Қазақша" });
    expect(ru).toHaveTextContent("RU");
    expect(kk).toHaveTextContent("ҚАЗ");
    expect(ru).toHaveAttribute("aria-current", "true");
    expect(document.documentElement.lang).toBe("ru");

    await user.click(kk);

    expect(document.documentElement.lang).toBe("kk");
    expect(localStorage.getItem(LANGUAGE_KEY)).toBe("kk");
    expect(i18n.language).toBe("kk");
    // подписи переключателей и соседний ColorSchemeSwitcher уже на казахском
    expect(screen.getByRole("group", { name: "Интерфейс тілі" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Түс схемасы/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Қазақша" })).toHaveAttribute("aria-current", "true");

    await user.click(screen.getByRole("button", { name: "Орысша" }));
    expect(document.documentElement.lang).toBe("ru");
    expect(localStorage.getItem(LANGUAGE_KEY)).toBe("ru");
  });

  it("?lang=kk в адресе включает казахский и запоминает выбор; другие параметры сохраняются", async () => {
    renderAt("/b/demo?s=time&lang=kk");
    expect(await screen.findByRole("group", { name: "Интерфейс тілі" })).toBeInTheDocument();
    expect(localStorage.getItem(LANGUAGE_KEY)).toBe("kk");
    expect(document.documentElement.lang).toBe("kk");
    expect(screen.getByTestId("loc")).toHaveTextContent("/b/demo?s=time&lang=kk");
  });

  it("смена языка переключателем правит ?lang= в адресе, чтобы перезагрузка не откатила выбор", async () => {
    const user = userEvent.setup();
    renderAt("/b/demo?lang=kk&s=time");
    await user.click(await screen.findByRole("button", { name: "Орысша" }));
    expect(screen.getByTestId("loc")).toHaveTextContent("lang=ru");
    expect(screen.getByTestId("loc")).toHaveTextContent("s=time");
    expect(localStorage.getItem(LANGUAGE_KEY)).toBe("ru");
  });

  it("сохранённый kk не действует в суперадминке: интерфейс русский, <html lang=ru>, выбор не сброшен", () => {
    localStorage.setItem(LANGUAGE_KEY, "kk");
    for (const path of ["/superadmin", "/superadmin/login", "/nope"]) {
      const { unmount } = renderAt(path);
      expect(i18n.language, path).toBe("ru");
      expect(document.documentElement.lang, path).toBe("ru");
      expect(localStorage.getItem(LANGUAGE_KEY), path).toBe("kk");
      unmount();
    }
  });

  it("кабинет и вход следуют сохранённому языку", () => {
    localStorage.setItem(LANGUAGE_KEY, "kk");
    for (const path of ["/admin", "/admin/login", "/invite/accept", "/auth/reset-password"]) {
      const { unmount } = renderAt(path);
      expect(i18n.language, path).toBe("kk");
      expect(document.documentElement.lang, path).toBe("kk");
      unmount();
    }
  });

  it("при переходе из суперадминки на клиентскую страницу возвращается сохранённый язык", async () => {
    localStorage.setItem(LANGUAGE_KEY, "kk");
    const user = userEvent.setup();
    const { Link } = await import("react-router-dom");
    render(
      <MemoryRouter initialEntries={["/superadmin"]}>
        <LanguageProvider>
          <Link to="/b/demo">к записи</Link>
          <Routes>
            <Route path="/superadmin" element={<p>суперадминка</p>} />
            <Route path="/b/:slug" element={<ClientTopBar />} />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>,
    );
    expect(i18n.language).toBe("ru");
    await user.click(screen.getByRole("link", { name: "к записи" }));
    expect(i18n.language).toBe("kk");
    expect(document.documentElement.lang).toBe("kk");
  });
});

describe("лендинг на казахском", () => {
  const renderLanding = (path = "/") =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <LanguageProvider>
          <Landing />
        </LanguageProvider>
      </MemoryRouter>,
    );

  it("компактная кнопка в шапке: 44×44, код второго языка и понятный aria-label", async () => {
    const user = userEvent.setup();
    renderLanding();
    const btn = screen.getByRole("button", { name: "Переключить язык на казахский" });
    expect(btn).toHaveTextContent("ҚАЗ");
    expect(btn.className).toContain("size-11");

    await user.click(btn);

    const back = screen.getByRole("button", { name: "Тілді орыс тіліне ауыстыру" });
    expect(back).toHaveTextContent("РУС");
    expect(document.documentElement.lang).toBe("kk");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Автосервистерге арналған онлайн-жазылу");
    expect(screen.getAllByRole("link", { name: "СТО үшін кіру" })).toHaveLength(2); // шапка и подвал
    // разделы и якоря на казахском, id якорей прежние
    expect(screen.getByRole("link", { name: "Мүмкіндіктер" })).toHaveAttribute("href", "#features");
  });

  it("?lang=kk сразу даёт казахский лендинг, ссылки WhatsApp остаются прежними", () => {
    renderLanding("/?lang=kk");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("онлайн-жазылу");
    const wa = screen.getAllByRole("link", { name: /WhatsApp/ });
    expect(wa.length).toBeGreaterThan(0);
    for (const a of wa) expect(a.getAttribute("href")).toContain("wa.me/77076501190");
  });

  it("русский по умолчанию", () => {
    renderLanding();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Онлайн-запись для автосервисов");
  });
});

describe("талон на казахском", () => {
  const booking: BookingPublic = {
    id: "b1",
    status: "confirmed",
    start_time: "2026-10-14T14:30:00+05:00",
    end_time: "2026-10-14T15:00:00+05:00",
    service_name: "Замена масла",
    service_price: 12000,
    currency: "KZT",
    organization_name: "Nomad Auto",
    organization_address: "Алматы, Абая 1",
    organization_phone: "+77011234567",
    car_brand_model: "Toyota Camry",
    car_plate: null,
  };

  it("заголовки, подписи строк, кнопки и цена", async () => {
    await act(async () => {
      await i18n.changeLanguage("kk");
    });
    render(
      <MemoryRouter>
        <Success booking={booking} timezone="Asia/Almaty" onAgain={() => {}} onCancel={async () => {}} linkUrl="https://x/y" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "Сіз жазылдыңыз" })).toBeInTheDocument();
    for (const label of ["Қызмет", "Қашан", "Қайда", "Көлік", "Құны"]) expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getByText(/^12\s000\s₸$/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Жазылудан бас тарту" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Тағы жазылу" })).toBeInTheDocument();
    expect(screen.getByText(/14 қазан/)).toBeInTheDocument();
  });
});
