import { currentLanguage, translate } from "@/i18n";
import type { Language } from "@/lib/language";

/* Валюты СТО. Коды должны совпадать с Currency на backend (backend/app/core/regions.py), там же
   значения по умолчанию по коду страны телефона (повторены в regionForCountry ниже). */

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

/** Название валюты на языке интерфейса (поле name у CURRENCIES — русское, его берут суперадминка и тесты). */
export function currencyName(code: CurrencyCode, lang: Language = currentLanguage()): string {
  return translate(`currencies.${code}`, { ns: "admin" }, lang);
}

/** Символ валюты; неизвестный или пустой код (старый ответ API) — тенге. */
export function currencySymbol(code?: string | null): string {
  return (CURRENCIES.find((c) => c.code === code) ?? CURRENCIES[0]).symbol;
}

/** Число с разрядами через неразрывный пробел и запятой-разделителем дроби: 12000 -> «12 000», 1234.5 -> «1 234,5».
    Своя группировка вместо toLocaleString: без данных локали браузер ставит запятую («12,000»). Одинакова для ru и kk. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  const [int, frac = ""] = Math.abs(Number(value.toFixed(3))).toString().split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00A0");
  return `${value < 0 ? "-" : ""}${grouped}${frac ? `,${frac}` : ""}`;
}

/** «12 000 ₸»: символ после суммы, разряды через неразрывный пробел. */
export function formatMoney(amount: number, code?: string | null): string {
  return `${formatNumber(amount)}\u00A0${currencySymbol(code)}`;
}
