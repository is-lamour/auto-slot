import { describe, expect, it } from "vitest";
import { formatPlate } from "@/components/booking/KzPlate";
import { formatPhoneDisplay } from "@/lib/format";
import {
  detectInternational,
  formatPhone,
  isCompletePhoneFor,
  phoneErrorFor,
  sanitizePhone,
  splitE164,
  toE164For,
} from "@/lib/phone";
import { normalizeForeignPlate, parsePlate } from "@/lib/plate";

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
