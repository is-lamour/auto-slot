import type { DaySchedule, TimeWindow } from "@/types";

/** Редактируемый вид дня: рабочий интервал + перерывы внутри него. Без потерь превращается в окна API. */
export interface DayDraft {
  day_of_week: number;
  is_day_off: boolean;
  start: string;
  end: string;
  breaks: TimeWindow[];
}

export const DEFAULT_START = "09:00";
export const DEFAULT_END = "18:00";

export function toDraft(day: DaySchedule): DayDraft {
  const w = [...day.windows].sort((a, b) => a.start.localeCompare(b.start));
  if (day.is_day_off || w.length === 0) {
    return { day_of_week: day.day_of_week, is_day_off: true, start: DEFAULT_START, end: DEFAULT_END, breaks: [] };
  }
  return {
    day_of_week: day.day_of_week,
    is_day_off: false,
    start: w[0].start,
    end: w[w.length - 1].end,
    breaks: w.slice(1).map((cur, i) => ({ start: w[i].end, end: cur.start })),
  };
}

export function toDay(d: DayDraft): DaySchedule {
  if (d.is_day_off) return { day_of_week: d.day_of_week, is_day_off: true, windows: [] };
  const breaks = [...d.breaks].sort((a, b) => a.start.localeCompare(b.start));
  const windows: TimeWindow[] = [];
  let cursor = d.start;
  for (const b of breaks) {
    windows.push({ start: cursor, end: b.start });
    cursor = b.end;
  }
  windows.push({ start: cursor, end: d.end });
  return { day_of_week: d.day_of_week, is_day_off: false, windows };
}

export type DayErrors = { hours?: string; breaks?: Record<number, string> };

/** Ошибки дня по тем же правилам, что у backend (конец позже начала, перерывы внутри смены и без пересечений). */
export function validateDay(d: DayDraft, msg: { order: string; overlap: string; empty: string }): DayErrors | null {
  if (d.is_day_off) return null;
  const errors: DayErrors = {};
  if (!d.start || !d.end) errors.hours = msg.empty;
  else if (d.end <= d.start) errors.hours = msg.order;

  const sorted = d.breaks.map((b, index) => ({ ...b, index })).sort((a, b) => a.start.localeCompare(b.start));
  const bad: Record<number, string> = {};
  sorted.forEach((b, i) => {
    if (!b.start || !b.end) bad[b.index] = msg.empty;
    else if (b.end <= b.start) bad[b.index] = msg.order;
    else if (!errors.hours && (b.start <= d.start || b.end >= d.end)) bad[b.index] = msg.order;
    else if (i > 0 && sorted[i - 1].end && b.start < sorted[i - 1].end) bad[b.index] = msg.overlap;
  });
  if (Object.keys(bad).length) errors.breaks = bad;
  return errors.hours || errors.breaks ? errors : null;
}
