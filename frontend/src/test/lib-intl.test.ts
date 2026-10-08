import { describe, expect, it } from "vitest";
import { formatPlate } from "@/components/booking/KzPlate";
import { CURRENCIES, currencySymbol, formatMoney } from "@/lib/currency";
import { formatPhoneDisplay, formatPrice } from "@/lib/format";
import {
  COUNTRIES,
  detectInternational,
  formatPhone,
  isCompletePhoneFor,
  phoneErrorFor,
  sanitizePhone,
  splitE164,
  toE164For,
} from "@/lib/phone";
import { normalizeForeignPlate, parsePlate } from "@/lib/plate";
import { regionForCountry } from "@/lib/regions";

describe("международные телефоны", () => {
  it.each([
    ["kg", "555 123 456", "555123456"],
    ["kg", "+996 555 123 456", "555123456"],
    ["kg", "996555123456", "555123456"],
    ["kg", "0555 123 456", "555123456"],
    ["kg", "5551234567890", "555123456"],
    ["uz", "+998 90 123 45 67", "901234567"],
    ["uz", "998901234567", "901234567"],
    ["uz", "90-123-45-67", "901234567"],
    ["kz", "8 701 123 45 67", "7011234567"],
    ["other", "+1 (202) 555-0100", "12025550100"],
    ["other", "1234567890123456789", "123456789012345"],
  ] as const)("sanitize %s %s", (country, raw, expected) => expect(sanitizePhone(country, raw)).toBe(expected));

  it("форматирует по группам страны", () => {
    expect(formatPhone("kz", "7011234567")).toBe("701 123 45 67");
    expect(formatPhone("kg", "555123456")).toBe("555 123 456");
    expect(formatPhone("kg", "5551")).toBe("555 1");
    expect(formatPhone("uz", "901234567")).toBe("90 123 45 67");
    expect(formatPhone("uz", "9")).toBe("9");
    expect(formatPhone("other", "12025550100")).toBe("120 255 501 00");
  });

  it("полнота номера зависит от страны", () => {
    expect(isCompletePhoneFor("kz", "7011234567")).toBe(true);
    expect(isCompletePhoneFor("kz", "701123456")).toBe(false);
    expect(isCompletePhoneFor("kg", "555123456")).toBe(true);
    expect(isCompletePhoneFor("kg", "5551234567")).toBe(false);
    expect(isCompletePhoneFor("uz", "90123456")).toBe(false);
    expect(isCompletePhoneFor("other", "1234567")).toBe(false); // < 8 цифр
    expect(isCompletePhoneFor("other", "12345678")).toBe(true);
    expect(isCompletePhoneFor("other", "012345678")).toBe(false); // код страны не начинается с 0
    expect(isCompletePhoneFor("other", "1234567890123456")).toBe(false);
  });

  it("E.164 для каждой страны", () => {
    expect(toE164For("kz", "7011234567")).toBe("+77011234567");
    expect(toE164For("kg", "555123456")).toBe("+996555123456");
    expect(toE164For("uz", "901234567")).toBe("+998901234567");
    expect(toE164For("other", "12025550100")).toBe("+12025550100");
  });

  it("вставка с «+» определяет страну", () => {
    expect(detectInternational("+996 555 123 456")).toEqual({ country: "kg", digits: "555123456" });
    expect(detectInternational("+998901234567")).toEqual({ country: "uz", digits: "901234567" });
    expect(detectInternational("+7 701 123 45 67")).toEqual({ country: "kz", digits: "7011234567" });
    expect(detectInternational("+90 532 123 45 67")).toEqual({ country: "other", digits: "905321234567" });
    expect(detectInternational("701 123 45 67")).toBeNull();
    expect(detectInternational("+")).toBeNull();
  });

  it("splitE164 разбирает сохранённый номер", () => {
    expect(splitE164("+996555123456")).toEqual({ country: "kg", digits: "555123456" });
    expect(splitE164("+77011234567")).toEqual({ country: "kz", digits: "7011234567" });
  });

  it("тексты ошибок", () => {
    expect(phoneErrorFor("kz")).toBe("Введите 10 цифр номера, например 701 123 45 67");
    expect(phoneErrorFor("kg")).toBe("Введите 9 цифр номера, например 555 123 456");
    expect(phoneErrorFor("other")).toMatch(/кодом страны.*8.*15/);
  });

  it("показ номера в админке: +996 и +998 по группам", () => {
    expect(formatPhoneDisplay("+996555123456")).toBe("+996 555 123 456");
    expect(formatPhoneDisplay("+998901234567")).toBe("+998 90 123 45 67");
    expect(formatPhoneDisplay("+12025550100")).toBe("+12025550100");
  });
});

describe("иностранный номер авто", () => {
  it("свободный ввод: заглавные, пробел и дефис, без спецсимволов", () => {
    expect(normalizeForeignPlate("ab  1234-cd")).toBe("AB 1234-CD");
    expect(normalizeForeignPlate("  a*b#1")).toBe("AB1");
    expect(normalizeForeignPlate("о123ко")).toBe("О123КО");
    expect(normalizeForeignPlate("1".repeat(30))).toHaveLength(20);
  });

  it("formatPlate не портит и не обрезает не-казахстанские номера", () => {
    expect(formatPlate("AB1234-CD")).toBe("AB1234-CD");
    expect(formatPlate("ABCD123")).toBe("ABCD123");
    expect(formatPlate("123ABC02")).toBe("123 ABC 02");
    expect(parsePlate("AB1234-CD")).toBeNull();
  });
});

describe("страны СНГ в выборе телефона", () => {
  const CIS = [
    // id, код, национальная часть, как показываем, E.164
    ["by", "375", "291234567", "29 123 45 67", "+375291234567"],
    ["tj", "992", "931234567", "93 123 45 67", "+992931234567"],
    ["az", "994", "501234567", "50 123 45 67", "+994501234567"],
    ["ge", "995", "555123456", "555 12 34 56", "+995555123456"],
    ["am", "374", "77123456", "77 123 456", "+37477123456"],
    ["md", "373", "69123456", "69 123 456", "+37369123456"],
    ["tm", "993", "65123456", "65 123456", "+99365123456"],
  ] as const;

  it.each(CIS)("%s: цифры, маска, полнота, E.164, вставка с «+»", (id, code, national, shown, e164) => {
    expect(sanitizePhone(id, `+${code} ${shown}`)).toBe(national);
    expect(sanitizePhone(id, `${code}${national}`)).toBe(national);
    expect(formatPhone(id, national)).toBe(shown);
    expect(isCompletePhoneFor(id, national)).toBe(true);
    expect(isCompletePhoneFor(id, national.slice(0, -1))).toBe(false);
    expect(toE164For(id, national)).toBe(e164);
    expect(detectInternational(e164)).toEqual({ country: id, digits: national });
    expect(splitE164(e164)).toEqual({ country: id, digits: national });
    expect(formatPhoneDisplay(e164)).toBe(`+${code} ${shown}`);
  });

  it("ведущий ноль местной записи отбрасывается (Армения, Азербайджан, Молдова)", () => {
    expect(sanitizePhone("am", "077 123 456")).toBe("77123456");
    expect(sanitizePhone("az", "050 123 45 67")).toBe("501234567");
    expect(sanitizePhone("md", "069 123 456")).toBe("69123456");
  });

  it("сообщение об ошибке называет нужное число цифр", () => {
    expect(phoneErrorFor("am")).toBe("Введите 8 цифр номера, например 77 123 456");
    expect(phoneErrorFor("by")).toBe("Введите 9 цифр номера, например 29 123 45 67");
  });

  it("список стран: все с флагом и названием, «Другая страна» последняя", () => {
    expect(COUNTRIES.map((c) => c.id)).toEqual(["kz", "kg", "uz", "by", "tj", "az", "ge", "am", "md", "tm", "other"]);
    for (const c of COUNTRIES) expect(Boolean(c.flag && c.name)).toBe(true);
  });
});

describe("валюты", () => {
  it("тринадцать валют, символ после суммы, неизвестный код — тенге", () => {
    expect(CURRENCIES.map((c) => c.code)).toEqual([
      "KZT", "RUB", "KGS", "UZS", "BYN", "AZN", "GEL", "AMD", "TJS", "MDL", "TMT", "USD", "EUR",
    ]);
    const symbols = { KZT: "₸", RUB: "₽", KGS: "сом", UZS: "сум", BYN: "Br", AZN: "₼", GEL: "₾", AMD: "֏", USD: "$", EUR: "€" };
    for (const [code, symbol] of Object.entries(symbols)) expect(formatMoney(12000, code)).toBe(`12 000 ${symbol}`);
    expect(formatPrice(12000)).toBe("12 000 ₸");
    expect(formatPrice(12000, null)).toBe("12 000 ₸");
    expect(formatPrice(1500, "USD")).toBe("1 500 $");
    expect(currencySymbol("XXX")).toBe("₸");
  });

  it("валюта и пояс по стране телефона", () => {
    expect(regionForCountry("kz")).toEqual({ currency: "KZT", timezone: "Asia/Almaty" });
    expect(regionForCountry("kg")).toEqual({ currency: "KGS", timezone: "Asia/Bishkek" });
    expect(regionForCountry("by")).toEqual({ currency: "BYN", timezone: "Europe/Minsk" });
    expect(regionForCountry("ge")).toEqual({ currency: "GEL", timezone: "Asia/Tbilisi" });
    expect(regionForCountry("tm")).toEqual({ currency: "TMT", timezone: "Asia/Ashgabat" });
    expect(regionForCountry("other")).toEqual({ currency: "KZT", timezone: "Asia/Almaty" });
  });
});

describe("неполные номера из БД и вставки", () => {
  it("splitE164 не теряет цифры у неполного +7 и не ломает полные номера", () => {
    expect(splitE164("+7701")).toEqual({ country: "kz", digits: "701" });
    expect(splitE164("+77011234567")).toEqual({ country: "kz", digits: "7011234567" });
    expect(toE164For("kz", splitE164("+7701").digits)).toBe("+7701"); // туда и обратно без изменений
    expect(splitE164("+996555")).toEqual({ country: "kg", digits: "555" });
    expect(splitE164("+71231231212")).toEqual({ country: "kz", digits: "1231231212" });
  });
});
