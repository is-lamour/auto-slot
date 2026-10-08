import { describe, expect, it } from "vitest";
import { addDays, buildDays, dayParts, formatClock, formatDateLong, formatDateRelative, formatDateShort, groupSlots, isoToDate, partOfDay, todayInTz } from "@/lib/dates";
import { formatDuration, formatPhoneDisplay, formatPrice } from "@/lib/format";
import { buildIcs } from "@/lib/ics";
import { formatLocalPhone, isCompletePhone, sanitizeLocalPhone, toE164 } from "@/lib/phone";
import { normalizePlate, parsePlate } from "@/lib/plate";
import { brandForeground, parseHex, resolveTheme, rgbToHsl, themeStyle } from "@/lib/theme";
import { formatPlate } from "@/components/booking/KzPlate";

describe("dates (часовой пояс СТО)", () => {
  it("todayInTz берёт дату в поясе СТО, а не устройства", () => {
    const instant = new Date("2030-01-15T20:30:00Z"); // 16 янв, 01:30 в Алматы (UTC+5)
    expect(todayInTz("Asia/Almaty", instant)).toBe("2030-01-16");
    expect(todayInTz("UTC", instant)).toBe("2030-01-15");
    expect(todayInTz("America/Los_Angeles", instant)).toBe("2030-01-15");
  });

  it("addDays переходит через границы месяца и года", () => {
    expect(addDays("2030-01-31", 1)).toBe("2030-02-01");
    expect(addDays("2030-12-31", 1)).toBe("2031-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29"); // високосный
    expect(addDays("2030-03-01", -1)).toBe("2030-02-28");
  });

  it("buildDays даёт последовательные даты", () => {
    expect(buildDays("2030-01-30", 4)).toEqual(["2030-01-30", "2030-01-31", "2030-02-01", "2030-02-02"]);
  });

  it("dayParts: день недели по-русски, выходные, первое число", () => {
    const tue = dayParts("2030-01-15");
    expect(tue).toMatchObject({ weekday: "вт", day: 15, isWeekend: false, isFirstOfMonth: false });
    expect(dayParts("2030-01-19").isWeekend).toBe(true); // суббота
    expect(dayParts("2030-02-01")).toMatchObject({ isFirstOfMonth: true, month: "февр" });
  });

  it("formatDateLong", () => {
    expect(formatDateLong("2030-01-15")).toBe("вторник, 15 января");
  });

  it("короткая и относительная форма даты", () => {
    expect(formatDateShort("2030-01-15")).toBe("вт, 15 января");
    expect(formatDateRelative("2030-01-15", "2030-01-15")).toBe("Сегодня, 15 января");
    expect(formatDateRelative("2030-01-16", "2030-01-15")).toBe("Завтра, 16 января");
    expect(formatDateRelative("2030-01-18", "2030-01-15")).toBe("пятница, 18 января");
  });

  it("части дня и группировка слотов", () => {
    expect(["09:00", "11:30", "12:00", "16:30", "17:00", "19:30"].map(partOfDay)).toEqual([
      "morning", "morning", "day", "day", "evening", "evening",
    ]);
    expect(groupSlots(["09:00", "13:00", "13:30"]).map((g) => [g.part, g.slots.length])).toEqual([
      ["morning", 1],
      ["day", 2],
    ]);
    expect(groupSlots([])).toEqual([]);
  });

  it("время и дата из ISO считаются в поясе СТО", () => {
    expect(formatClock("2030-01-15T10:30:00+05:00", "Asia/Almaty")).toBe("10:30");
    expect(formatClock("2030-01-15T10:30:00+05:00", "UTC")).toBe("05:30");
    expect(isoToDate("2030-01-15T23:30:00+05:00", "Asia/Almaty")).toBe("2030-01-15");
  });
});

describe("format", () => {
  it("цена, длительность, телефон", () => {
    expect(formatPrice(12000)).toBe("12\u00A0000\u00A0₸");
    expect(formatDuration(30)).toBe("30\u00A0мин");
    expect(formatDuration(60)).toBe("1\u00A0ч");
    expect(formatDuration(75)).toBe("1\u00A0ч 15\u00A0мин");
    expect(formatPhoneDisplay("+77011234567")).toBe("+7 701 123 45 67");
    expect(formatPhoneDisplay("abc")).toBe("abc");
  });
});

describe("phone", () => {
  it.each([
    ["701 123 45 67", "7011234567"],
    ["8 (701) 123-45-67", "7011234567"],
    ["+7 701 123 45 67", "7011234567"],
    ["77011234567", "7011234567"],
    ["70112345678999", "7011234567"],
  ])("sanitize %s", (raw, expected) => expect(sanitizeLocalPhone(raw)).toBe(expected));

  it("лишняя цифра на полном номере игнорируется, а не сдвигает номер", () => {
    expect(sanitizeLocalPhone("701 123 45 678", "7011234567")).toBe("7011234567");
  });

  it("вставка с кодом страны срезает код, даже поверх заполненного поля", () => {
    expect(sanitizeLocalPhone("+7 701 123 45 67", "7011234567")).toBe("7011234567");
    expect(sanitizeLocalPhone("87011234567", "7011234567")).toBe("7011234567");
    expect(sanitizeLocalPhone("77011234567", "70")).toBe("7011234567");
  });

  it("форматирует по мере набора", () => {
    expect(formatLocalPhone("")).toBe("");
    expect(formatLocalPhone("70")).toBe("70");
    expect(formatLocalPhone("7011")).toBe("701 1");
    expect(formatLocalPhone("701123")).toBe("701 123");
    expect(formatLocalPhone("7011234567")).toBe("701 123 45 67");
  });

  it("полнота и E.164", () => {
    expect(isCompletePhone("7011234567")).toBe(true);
    expect(isCompletePhone("701123456")).toBe(false);
    expect(toE164("7011234567")).toBe("+77011234567");
  });
});

describe("plate", () => {
  it("нормализация и разбор", () => {
    expect(normalizePlate("123 abc-02")).toBe("123ABC02");
    expect(parsePlate("123ABC02")).toEqual({ number: "123", letters: "ABC", region: "02" });
    expect(parsePlate("123AB02")?.letters).toBe("AB");
    expect(parsePlate("ABC")).toBeNull();
  });
  it("прогрессивное форматирование", () => {
    expect(formatPlate("1")).toBe("1");
    expect(formatPlate("123A")).toBe("123 A");
    expect(formatPlate("123ABC0")).toBe("123 ABC 0");
    expect(formatPlate("123ABC02")).toBe("123 ABC 02");
  });
});

describe("theme", () => {
  it("hex → hsl", () => {
    expect(parseHex("#ff0000")).toEqual([255, 0, 0]);
    expect(parseHex("2563eb")).toEqual([37, 99, 235]);
    expect(parseHex("nope")).toBeNull();
    expect(rgbToHsl([255, 0, 0])).toEqual([0, 100, 50]);
    expect(rgbToHsl([128, 128, 128])[1]).toBe(0);
  });

  it("цвет текста на бренде выбирается по контрасту", () => {
    expect(brandForeground([243, 184, 0])).toBe("216 12% 12%"); // жёлтый → тёмный текст
    expect(brandForeground([37, 99, 235])).toBe("0 0% 100%"); // синий → белый
    expect(brandForeground([20, 20, 20])).toBe("0 0% 100%");
  });

  it("themeStyle подставляет переменные и игнорирует мусор", () => {
    const style = themeStyle({ brand: "#2563eb", radius: "round" }) as Record<string, string>;
    expect(style["--brand"]).toMatch(/^\d+(\.\d+)? [\d.]+% [\d.]+%$/);
    expect(style["--brand-foreground"]).toBe("0 0% 100%");
    expect(style["--radius"]).toBe("1.25rem");
    expect(themeStyle({ brand: "javascript:alert(1)" })).toEqual({});
    expect(themeStyle(null)).toEqual({});
  });

  it("?brand= переопределяет тему организации", () => {
    const t = resolveTheme({ brand: "#111111", radius: "soft" }, new URLSearchParams("brand=2563eb&radius=sharp"));
    expect(t).toEqual({ brand: "#2563eb", radius: "sharp" });
    expect(resolveTheme({ brand: "#111111" }, new URLSearchParams("brand=zzz")).brand).toBe("#111111");
  });
});

describe("ics", () => {
  it("строит корректное событие в UTC и экранирует спецсимволы", () => {
    const ics = buildIcs({
      id: "abc",
      title: "Замена масла, Nomad Auto",
      startIso: "2030-01-15T10:00:00+05:00",
      endIso: "2030-01-15T10:30:00+05:00",
      location: "Алматы; ул. Тестовая",
    });
    expect(ics).toContain("DTSTART:20300115T050000Z");
    expect(ics).toContain("DTEND:20300115T053000Z");
    expect(ics).toContain("SUMMARY:Замена масла\\, Nomad Auto");
    expect(ics).toContain("LOCATION:Алматы\\; ул. Тестовая");
    expect(ics.split("\r\n")[0]).toBe("BEGIN:VCALENDAR");
  });

  it("напоминание за 2 часа до записи (VALARM внутри VEVENT)", () => {
    const lines = buildIcs({
      id: "abc",
      title: "Замена масла",
      startIso: "2030-01-15T10:00:00+05:00",
      endIso: "2030-01-15T10:30:00+05:00",
      location: "Алматы",
    }).split("\r\n");
    const alarm = lines.slice(lines.indexOf("BEGIN:VALARM"), lines.indexOf("END:VALARM") + 1);
    expect(alarm).toEqual(["BEGIN:VALARM", "TRIGGER:-PT2H", "ACTION:DISPLAY", "DESCRIPTION:Замена масла", "END:VALARM"]);
    expect(lines.indexOf("BEGIN:VALARM")).toBeLessThan(lines.indexOf("END:VEVENT"));
  });
});
