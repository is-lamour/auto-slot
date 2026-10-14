import { currentLanguage, translate } from "@/i18n";
import { INTL_LOCALE, type Language } from "@/lib/language";
import type { ISODate } from "@/types";

/* Все даты — «календарные» строки YYYY-MM-DD в часовом поясе СТО.
   Арифметика идёт через UTC-полночь, поэтому не зависит ни от пояса устройства, ни от DST. */

const toUtc = (d: ISODate) => {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day));
};
const fromUtc = (date: Date): ISODate => date.toISOString().slice(0, 10);

/** Сегодняшняя дата в часовом поясе СТО (а не устройства клиента). */
export function todayInTz(tz: string, now: Date = new Date()): ISODate {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function addDays(d: ISODate, n: number): ISODate {
  const date = toUtc(d);
  date.setUTCDate(date.getUTCDate() + n);
  return fromUtc(date);
}

export const buildDays = (start: ISODate, count: number): ISODate[] =>
  Array.from({ length: count }, (_, i) => addDays(start, i));

/* Форматтеры создаются лениво и кэшируются по локали: язык интерфейса меняется во время работы (ru-KZ / kk-KZ).
   Не переданный явно язык берётся текущий; в кабинете он всегда русский. */
const cache = new Map<string, Intl.DateTimeFormat>();
const fmt = (lang: Language, opts: Intl.DateTimeFormatOptions) => {
  const key = `${lang}|${JSON.stringify(opts)}`;
  let f = cache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(INTL_LOCALE[lang], { ...opts, timeZone: "UTC" });
    cache.set(key, f);
  }
  return f;
};

export const dayParts = (d: ISODate, lang: Language = currentLanguage()) => {
  const date = toUtc(d);
  return {
    weekday: fmt(lang, { weekday: "short" }).format(date),
    day: date.getUTCDate(),
    month: fmt(lang, { month: "short" }).format(date).replace(".", ""),
    isFirstOfMonth: date.getUTCDate() === 1,
    isWeekend: [0, 6].includes(date.getUTCDay()),
  };
};

export const formatDateLong = (d: ISODate, lang: Language = currentLanguage()) =>
  fmt(lang, { weekday: "long", day: "numeric", month: "long" }).format(toUtc(d));

/** «пн, 5 октября» — компактно, для сводок. */
export const formatDateShort = (d: ISODate, lang: Language = currentLanguage()) =>
  fmt(lang, { weekday: "short", day: "numeric", month: "long" }).format(toUtc(d));

/** «Сегодня, 5 октября» / «Завтра, 6 октября» / «среда, 7 октября». */
export function formatDateRelative(d: ISODate, today: ISODate, lang: Language = currentLanguage()): string {
  const dayMonth = () => fmt(lang, { day: "numeric", month: "long" }).format(toUtc(d));
  if (d === today) return `${translate("time.today", {}, lang)}, ${dayMonth()}`;
  if (d === addDays(today, 1)) return `${translate("time.tomorrow", {}, lang)}, ${dayMonth()}`;
  return formatDateLong(d, lang);
}

export type DayPart = "morning" | "day" | "evening";

export const partOfDay = (hhmm: string): DayPart => {
  const h = Number(hhmm.slice(0, 2));
  return h < 12 ? "morning" : h < 17 ? "day" : "evening";
};

/** Подпись части дня на текущем языке интерфейса. */
export const dayPartLabel = (part: DayPart, lang: Language = currentLanguage()): string =>
  translate(`time.${part}`, {}, lang);

export function groupSlots(slots: string[]): { part: DayPart; slots: string[] }[] {
  const groups: Record<DayPart, string[]> = { morning: [], day: [], evening: [] };
  for (const s of slots) groups[partOfDay(s)].push(s);
  return (Object.keys(groups) as DayPart[]).filter((p) => groups[p].length).map((p) => ({ part: p, slots: groups[p] }));
}

/** Время из ISO (с оффсетом) в поясе СТО: "10:30". */
export const formatClock = (iso: string, tz: string, lang: Language = currentLanguage()) =>
  new Intl.DateTimeFormat(INTL_LOCALE[lang], { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(
    new Date(iso),
  );

/** Календарная дата из ISO в поясе СТО. */
export const isoToDate = (iso: string, tz: string): ISODate => todayInTz(tz, new Date(iso));
