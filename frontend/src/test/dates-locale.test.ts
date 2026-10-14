import { afterEach, describe, expect, it, vi } from "vitest";
import { formatMoney, formatNumber } from "@/lib/currency";
import {
  addDays,
  buildDays,
  dayParts,
  formatClock,
  formatDateLong,
  formatDateRelative,
  formatDateShort,
  formatShortDateTime,
  isoToDate,
} from "@/lib/dates";
import type { Language } from "@/lib/language";
import type { ISODate } from "@/types";

/* Даты и суммы форматируются по собственным словарям, а не через Intl: в части браузеров нет данных локали kk,
   и Intl.DateTimeFormat молча даёт корневую локаль («Thu 15 M10»). Здесь — словари против ICU Node (полные данные)
   и против «сломанного» Intl. */

const LOCALE: Record<Language, string> = { ru: "ru-KZ", kk: "kk-KZ" };
const FORBIDDEN = /M\d{1,2}\b|\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/;

/** Каждый день 2024–2029 (включая високосные годы). */
const ALL_DAYS: ISODate[] = buildDays("2024-01-01", 6 * 366);
const icu = (lang: Language, d: ISODate, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(LOCALE[lang], { ...o, timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("русский словарь совпадает с ICU на каждый день 2024–2029", () => {
  it("формат «среда, 14 октября», «ср, 14 октября» и части плашки дня", () => {
    for (const d of ALL_DAYS) {
      expect(formatDateLong(d, "ru"), d).toBe(icu("ru", d, { weekday: "long", day: "numeric", month: "long" }));
      expect(formatDateShort(d, "ru"), d).toBe(icu("ru", d, { weekday: "short", day: "numeric", month: "long" }));
      const p = dayParts(d, "ru");
      expect(p.weekday, d).toBe(icu("ru", d, { weekday: "short" }));
      expect(p.month, d).toBe(icu("ru", d, { month: "short" }).replace(".", ""));
    }
  });
});

describe("казахский словарь", () => {
  it("месяцы и дни недели совпадают с ICU (с точностью до регистра и точки)", () => {
    for (const d of ALL_DAYS) {
      const long = icu("kk", d, { weekday: "long", day: "numeric", month: "long" });
      expect(formatDateLong(d, "kk"), d).toBe(long);
      expect(dayParts(d, "kk").month, d).toBe(icu("kk", d, { month: "short" }).replace(".", ""));
    }
  });

  it("месяцы полностью и коротко — как в ТЗ", () => {
    const long = ["қаңтар", "ақпан", "наурыз", "сәуір", "мамыр", "маусым", "шілде", "тамыз", "қыркүйек", "қазан", "қараша", "желтоқсан"];
    const short = ["қаң", "ақп", "нау", "сәу", "мам", "мау", "шіл", "там", "қыр", "қаз", "қар", "жел"];
    long.forEach((name, i) => {
      const d = `2026-${String(i + 1).padStart(2, "0")}-05` as ISODate;
      expect(formatDateLong(d, "kk")).toContain(`5 ${name},`);
      expect(dayParts(d, "kk").month).toBe(short[i]);
    });
  });

  it("плашки дней: Дс Сс Ср Бс Жм Сб Жк, начиная с понедельника 2026-10-12", () => {
    const week = buildDays("2026-10-12", 7).map((d) => dayParts(d, "kk").weekday);
    expect(week).toEqual(["Дс", "Сс", "Ср", "Бс", "Жм", "Сб", "Жк"]);
    expect(buildDays("2026-10-12", 7).map((d) => dayParts(d, "kk").isWeekend)).toEqual([false, false, false, false, false, true, true]);
  });

  it("выбранный день: «16 қазан, жұма» (число, месяц словом, день недели)", () => {
    expect(formatDateLong("2026-10-16", "kk")).toBe("16 қазан, жұма");
    expect(formatDateLong("2026-10-14", "kk")).toBe("14 қазан, сәрсенбі");
    expect(formatDateLong("2026-01-01", "kk")).toBe("1 қаңтар, бейсенбі");
  });

  it("сводка и «сегодня / завтра»", () => {
    expect(formatDateShort("2026-10-16", "kk")).toBe("16 қазан, Жм");
    expect(formatDateRelative("2026-10-16", "2026-10-16", "kk")).toBe("Бүгін, 16 қазан");
    expect(formatDateRelative("2026-10-17", "2026-10-16", "kk")).toBe("Ертең, 17 қазан");
    expect(formatDateRelative("2026-10-19", "2026-10-16", "kk")).toBe("19 қазан, дүйсенбі");
  });

  it("первое число месяца помечается для ленты дат", () => {
    expect(dayParts("2026-11-01", "kk")).toMatchObject({ day: 1, month: "қар", weekday: "Жк", isFirstOfMonth: true });
  });
});

describe("не зависит от Intl: «сломанный» браузер без данных kk", () => {
  /** Корневая локаль CLDR: именно её видели на проде. */
  const stubRootIntl = () =>
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation((() => ({
      format: (d: Date) => `Thu ${d.getUTCDate()} M${d.getUTCMonth() + 1}`,
      formatToParts: () => [],
    })) as unknown as typeof Intl.DateTimeFormat);

  it("вывод не меняется и Intl.DateTimeFormat не вызывается", () => {
    const spy = stubRootIntl();
    for (const lang of ["ru", "kk"] as const) {
      const out = [
        formatDateLong("2026-10-16", lang),
        formatDateShort("2026-10-16", lang),
        formatDateRelative("2026-10-16", "2026-10-16", lang),
        formatDateRelative("2026-10-17", "2026-10-16", lang),
        ...buildDays("2026-10-16", 10).flatMap((d) => Object.values(dayParts(d, lang)).map(String)),
      ].join(" | ");
      expect(out, lang).not.toMatch(FORBIDDEN);
    }
    expect(formatDateLong("2026-10-16", "kk")).toBe("16 қазан, жұма");
    expect(dayParts("2026-10-15", "kk")).toMatchObject({ weekday: "Бс", month: "қаз", day: 15 });
    expect(spy).not.toHaveBeenCalled();
  });

  it("суммы не зависят от toLocaleString (в таком браузере вышло бы «12,000»)", () => {
    vi.spyOn(Number.prototype, "toLocaleString").mockReturnValue("12,000");
    expect(formatMoney(12000, "KZT")).toBe("12 000 ₸");
    expect(formatNumber(1234567)).toBe("1 234 567");
  });
});

describe("суммы: ручная группировка", () => {
  it("совпадает с ICU ru-KZ и kk-KZ на целых и дробных значениях", () => {
    const samples = [0, 5, 99, 100, 999, 1000, 1500, 12000, 100000, 123456, 1000000, 100000000, 1234.5, 0.5, 12.25, -12000, -5];
    for (const n of samples) {
      const grouped = formatNumber(n);
      expect(grouped, String(n)).toBe(n.toLocaleString("ru-KZ"));
      expect(grouped, String(n)).toBe(n.toLocaleString("kk-KZ"));
    }
  });

  it("цена со знаком валюты через неразрывный пробел", () => {
    expect(formatMoney(12000, "KZT")).toBe("12 000 ₸");
    expect(formatMoney(8500, "RUB")).toBe("8 500 ₽");
    expect(formatMoney(0, null)).toBe("0 ₸");
    expect(formatMoney(100000000, "KZT")).toBe("100 000 000 ₸");
  });

  it("нечисловые значения не ломают отрисовку", () => {
    expect(formatNumber(Number.NaN)).toBe("NaN");
  });
});

describe("время и служебные даты", () => {
  it("formatClock: пояс СТО, 24 часа, полночь — 00:00", () => {
    expect(formatClock("2026-10-14T10:30:00+05:00", "Asia/Almaty")).toBe("10:30");
    expect(formatClock("2026-10-13T19:00:00Z", "Asia/Almaty")).toBe("00:00");
    expect(formatClock("2026-10-14T09:05:00Z", "Europe/Moscow")).toBe("12:05");
  });

  it("formatShortDateTime: «14.10, 15:05» в часовом поясе устройства", () => {
    const iso = new Date(2026, 9, 14, 15, 5).toISOString();
    expect(formatShortDateTime(iso)).toBe("14.10, 15:05");
  });

  it("арифметика и календарные границы не затронуты", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(isoToDate("2026-10-13T19:00:00Z", "Asia/Almaty")).toBe("2026-10-14");
  });
});
