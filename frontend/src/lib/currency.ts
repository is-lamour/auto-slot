/* Валюты СТО. Коды должны совпадать с Currency на backend (backend/app/core/regions.py), там же
   значения по умолчанию по коду страны телефона (повторены в regionForCountry ниже). */

import { currentLanguage } from "@/i18n";
import { INTL_LOCALE, type Language } from "@/lib/language";

export const CURRENCIES = [
  { code: "KZT", symbol: "₸", name: "Казахстанский тенге" },
  { code: "RUB", symbol: "₽", name: "Российский рубль" },
  { code: "KGS", symbol: "сом", name: "Кыргызский сом" },
  { code: "UZS", symbol: "сум", name: "Узбекский сум" },
  { code: "BYN", symbol: "Br", name: "Белорусский рубль" },
  { code: "AZN", symbol: "₼", name: "Азербайджанский манат" },
  { code: "GEL", symbol: "₾", name: "Грузинский лари" },
  { code: "AMD", symbol: "֏", name: "Армянский драм" },
  { code: "TJS", symbol: "смн", name: "Таджикский сомони" },
  { code: "MDL", symbol: "лей", name: "Молдавский лей" },
  { code: "TMT", symbol: "m", name: "Туркменский манат" },
  { code: "USD", symbol: "$", name: "Доллар США" },
  { code: "EUR", symbol: "€", name: "Евро" },
] as const;

export type CurrencyCode = (typeof CURRENCIES)[number]["code"];

export const DEFAULT_CURRENCY: CurrencyCode = "KZT";

/** Символ валюты; неизвестный или пустой код (старый ответ API) — тенге. */
export function currencySymbol(code?: string | null): string {
  return (CURRENCIES.find((c) => c.code === code) ?? CURRENCIES[0]).symbol;
}

/** «12 000 ₸»: символ после суммы, разряды через неразрывный пробел. */
export function formatMoney(amount: number, code?: string | null, lang: Language = currentLanguage()): string {
  return `${amount.toLocaleString(INTL_LOCALE[lang])} ${currencySymbol(code)}`;
}
