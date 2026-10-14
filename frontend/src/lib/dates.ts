import { currentLanguage, translate } from "@/i18n";
import type { Language } from "@/lib/language";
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

/* Названия месяцев и дней недели — собственные словари, а не Intl.DateTimeFormat.
   Причина: в части браузеров (встроенные браузеры приложений, урезанные сборки WebView) нет данных локали kk,
   и Intl молча откатывается на корневую локаль CLDR: «Thu 15 M10» вместо «Бс 15 қазан». Для единообразия словарь
   есть и у ru; тест сверяет его с ICU. Индекс дня недели — Date.getUTCDay() (0 — воскресенье). */
const MONTHS_LONG: Record<Language, readonly string[]> = {
  ru: ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"],
  kk: ["қаңтар", "ақпан", "наурыз", "сәуір", "мамыр", "маусым", "шілде", "тамыз", "қыркүйек", "қазан", "қараша", "желтоқсан"],
};
const MONTHS_SHORT: Record<Language, readonly string[]> = {
  ru: ["янв", "февр", "март", "апр", "май", "июнь", "июль", "авг", "сент", "окт", "нояб", "дек"],
  kk: ["қаң", "ақп", "нау", "сәу", "мам", "мау", "шіл", "там", "қыр", "қаз", "қар", "жел"],
};
const WEEKDAYS_LONG: Record<Language, readonly string[]> = {
  ru: ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"],
  kk: ["жексенбі", "дүйсенбі", "сейсенбі", "сәрсенбі", "бейсенбі", "жұма", "сенбі"],
};
const WEEKDAYS_SHORT: Record<Language, readonly string[]> = {
  ru: ["вс", "пн", "вт", "ср", "чт", "пт", "сб"],
  kk: ["Жк", "Дс", "Сс", "Ср", "Бс", "Жм", "Сб"],
};

/** Число, месяц и день недели в порядке, принятом в языке: «среда, 14 октября» / «14 қазан, сәрсенбі». */
const withWeekday = (lang: Language, weekday: string, dayMonth: string) =>
  lang === "kk" ? `${dayMonth}, ${weekday}` : `${weekday}, ${dayMonth}`;

const dayMonthOf = (date: Date, lang: Language) => `${date.getUTCDate()} ${MONTHS_LONG[lang][date.getUTCMonth()]}`;

export const dayParts = (d: ISODate, lang: Language = currentLanguage()) => {
  const date = toUtc(d);
  return {
    weekday: WEEKDAYS_SHORT[lang][date.getUTCDay()],
    day: date.getUTCDate(),
    month: MONTHS_SHORT[lang][date.getUTCMonth()],
    isFirstOfMonth: date.getUTCDate() === 1,
    isWeekend: [0, 6].includes(date.getUTCDay()),
  };
};

/** «среда, 14 октября» / «14 қазан, сәрсенбі». */
export const formatDateLong = (d: ISODate, lang: Language = currentLanguage()) => {
  const date = toUtc(d);
  return withWeekday(lang, WEEKDAYS_LONG[lang][date.getUTCDay()], dayMonthOf(date, lang));
};

/** «пн, 5 октября» / «5 қазан, Дс» — компактно, для сводок. */
export const formatDateShort = (d: ISODate, lang: Language = currentLanguage()) => {
  const date = toUtc(d);
  return withWeekday(lang, WEEKDAYS_SHORT[lang][date.getUTCDay()], dayMonthOf(date, lang));
};

/** «Сегодня, 5 октября» / «Завтра, 6 октября» / «среда, 7 октября». */
export function formatDateRelative(d: ISODate, today: ISODate, lang: Language = currentLanguage()): string {
  if (d === today) return `${translate("time.today", {}, lang)}, ${dayMonthOf(toUtc(d), lang)}`;
  if (d === addDays(today, 1)) return `${translate("time.tomorrow", {}, lang)}, ${dayMonthOf(toUtc(d), lang)}`;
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

/** Время из ISO (с оффсетом) в поясе СТО: "10:30". Цифры и формат не зависят от языка интерфейса.
    en-GB + h23: полночь — «00:00» (а не «24:00», как у hour12:false в некоторых движках). */
export const formatClock = (iso: string, tz: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));

/** Дата и время из ISO в часовом поясе устройства: «14.10, 15:30» — для служебных подписей (срок ссылки и т. п.). */
export function formatShortDateTime(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Календарная дата из ISO в поясе СТО. */
export const isoToDate = (iso: string, tz: string): ISODate => todayInTz(tz, new Date(iso));
