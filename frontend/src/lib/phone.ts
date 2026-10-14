/* Телефон: код страны выбирается отдельно, пользователь вводит национальную часть.
   Для казахстанского/российского +7 — 10 цифр (маска «701 123 45 67»), для +996 и +998 — 9 цифр,
   для «Другой страны» вводится полный номер с кодом (8–15 цифр, E.164). */

import { currentLanguage, translate } from "@/i18n";
import type { Language } from "@/lib/language";

export type CountryId = "kz" | "kg" | "uz" | "by" | "tj" | "az" | "ge" | "am" | "md" | "tm" | "other";

export interface Country {
  id: CountryId;
  /** Код без «+»; у «Другой страны» пустой: код вводится вместе с номером */
  code: string;
  name: string;
  flag: string;
  /** Сколько цифр национальной части; null — свободный ввод полного номера */
  national: number | null;
  /** Группировка цифр при отображении */
  groups: number[];
  placeholder: string;
}

export const COUNTRIES: readonly Country[] = [
  { id: "kz", code: "7", name: "Казахстан / Россия", flag: "🇰🇿", national: 10, groups: [3, 3, 2, 2], placeholder: "701 123 45 67" },
  { id: "kg", code: "996", name: "Кыргызстан", flag: "🇰🇬", national: 9, groups: [3, 3, 3], placeholder: "555 123 456" },
  { id: "uz", code: "998", name: "Узбекистан", flag: "🇺🇿", national: 9, groups: [2, 3, 2, 2], placeholder: "90 123 45 67" },
  { id: "by", code: "375", name: "Беларусь", flag: "🇧🇾", national: 9, groups: [2, 3, 2, 2], placeholder: "29 123 45 67" },
  { id: "tj", code: "992", name: "Таджикистан", flag: "🇹🇯", national: 9, groups: [2, 3, 2, 2], placeholder: "93 123 45 67" },
  { id: "az", code: "994", name: "Азербайджан", flag: "🇦🇿", national: 9, groups: [2, 3, 2, 2], placeholder: "50 123 45 67" },
  { id: "ge", code: "995", name: "Грузия", flag: "🇬🇪", national: 9, groups: [3, 2, 2, 2], placeholder: "555 12 34 56" },
  { id: "am", code: "374", name: "Армения", flag: "🇦🇲", national: 8, groups: [2, 3, 3], placeholder: "77 123 456" },
  { id: "md", code: "373", name: "Молдова", flag: "🇲🇩", national: 8, groups: [2, 3, 3], placeholder: "69 123 456" },
  { id: "tm", code: "993", name: "Туркменистан", flag: "🇹🇲", national: 8, groups: [2, 6], placeholder: "65 123456" },
  { id: "other", code: "", name: "Другая страна", flag: "🌐", national: null, groups: [], placeholder: "Номер с кодом страны" },
];

export const DEFAULT_COUNTRY: CountryId = "kz";
const OTHER_MIN = 8;
const OTHER_MAX = 15;

export const getCountry = (id: CountryId): Country => COUNTRIES.find((c) => c.id === id) ?? COUNTRIES[0];

/** Достаёт до 10 цифр. Понимает вставку «8 701…», «+7 701…», «7701…».
 *
 *  previous — уже введённые цифры. Нужны, чтобы отличить вставку «77011234567» (срезаем код страны)
 *  от случайного лишнего нажатия на полном номере «7011234567» + «8» (лишнюю цифру просто игнорируем,
 *  а не сдвигаем весь номер). */
export function sanitizeLocalPhone(raw: string, previous = ""): string {
  let digits = raw.replace(/\D/g, "");
  const looksLikePasteWithCode =
    digits.length === 11 && (digits[0] === "8" || raw.trim().startsWith("+") || (digits[0] === "7" && previous.length < 10));
  if (looksLikePasteWithCode) digits = digits.slice(1);
  return digits.slice(0, 10);
}

/** "7011234567" → "701 123 45 67" (по мере набора). */
export function formatLocalPhone(digits: string): string {
  const parts = [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6, 8), digits.slice(8, 10)];
  return parts.filter(Boolean).join(" ");
}

export const isCompletePhone = (digits: string) => /^\d{10}$/.test(digits);

export const toE164 = (digits: string) => `+7${digits}`;

/* ── Международный ввод ─────────────────────────────────────────────────────── */

/** Цифры, которые лежат в поле выбранной страны (код страны срезается при вставке). */
export function sanitizePhone(country: CountryId, raw: string, previous = ""): string {
  if (country === "kz") return sanitizeLocalPhone(raw, previous);
  const c = getCountry(country);
  let digits = raw.replace(/\D/g, "");
  if (c.national === null) return digits.slice(0, OTHER_MAX);
  if (digits.startsWith(c.code) && (raw.trim().startsWith("+") || digits.length === c.code.length + c.national)) {
    digits = digits.slice(c.code.length);
  }
  // Местная запись с ведущим нулём: 0555 123 456
  if (digits.length === c.national + 1 && digits[0] === "0") digits = digits.slice(1);
  return digits.slice(0, c.national);
}

export function formatPhone(country: CountryId, digits: string): string {
  if (country === "kz") return formatLocalPhone(digits);
  const c = getCountry(country);
  if (c.national === null) return digits.replace(/(\d{3})(?=\d)/g, "$1 ");
  const parts: string[] = [];
  let pos = 0;
  for (const g of c.groups) {
    const part = digits.slice(pos, pos + g);
    if (part) parts.push(part);
    pos += g;
  }
  return parts.join(" ");
}

export function isCompletePhoneFor(country: CountryId, digits: string): boolean {
  const c = getCountry(country);
  if (c.national === null) return digits.length >= OTHER_MIN && digits.length <= OTHER_MAX && digits[0] !== "0";
  return digits.length === c.national && /^\d+$/.test(digits);
}

/** Подсказка об ошибке под полем: «Введите 10 цифр номера, например 701 123 45 67». */
export function phoneErrorFor(country: CountryId, lang: Language = currentLanguage()): string {
  const c = getCountry(country);
  if (c.national === null) return translate("phone.errorOther", { min: OTHER_MIN, max: OTHER_MAX }, lang);
  return translate("phone.errorNational", { digits: c.national, example: c.placeholder }, lang);
}

export const toE164For = (country: CountryId, digits: string) => `+${getCountry(country).code}${digits}`;

/** Вставка международного номера «+996 555…» в поле другой страны: возвращает страну и её цифры.
 *  null — вставка не международная, обычный ввод. */
export function detectInternational(raw: string): { country: CountryId; digits: string } | null {
  if (!raw.trim().startsWith("+")) return null;
  const all = raw.replace(/\D/g, "");
  if (all.length < 2) return null;
  const known = COUNTRIES.find((c) => c.code && all.startsWith(c.code));
  // «+7…»: код всегда срезаем (sanitizeLocalPhone срезает его только у полного номера из 11 цифр,
  // а неполное «+7701» превратилось бы в «7701»)
  if (known) return { country: known.id, digits: known.id === "kz" ? all.slice(known.code.length, known.code.length + 10) : sanitizePhone(known.id, raw) };
  return { country: "other", digits: all.slice(0, OTHER_MAX) };
}

/** Страна и цифры из E.164 (например, «+996555123456»). */
export function splitE164(phone: string): { country: CountryId; digits: string } {
  return detectInternational(phone.startsWith("+") ? phone : `+${phone}`) ?? { country: DEFAULT_COUNTRY, digits: "" };
}
