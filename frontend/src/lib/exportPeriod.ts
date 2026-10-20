import { addDays } from "@/lib/dates";
import type { ISODate } from "@/types";

/** Самый длинный период выгрузки, дней включительно (backend: admin.MAX_RANGE_DAYS). */
export const EXPORT_MAX_DAYS = 93;

export type ExportPreset = "thisMonth" | "lastMonth" | "last30" | "custom";
export const EXPORT_PRESETS: readonly ExportPreset[] = ["thisMonth", "lastMonth", "last30", "custom"];

export type ExportRangeError = "dates" | "order" | "tooLong";

const firstOfMonth = (d: ISODate): ISODate => `${d.slice(0, 7)}-01`;

/** Даты пресета относительно сегодняшнего дня СТО. «Этот месяц» — с 1-го числа по сегодня. */
export function presetRange(preset: Exclude<ExportPreset, "custom">, today: ISODate): { from: ISODate; to: ISODate } {
  if (preset === "last30") return { from: addDays(today, -29), to: today };
  if (preset === "thisMonth") return { from: firstOfMonth(today), to: today };
  const lastDay = addDays(firstOfMonth(today), -1);
  return { from: firstOfMonth(lastDay), to: lastDay };
}

/** Дней в периоде, включая оба конца. */
export const daysInRange = (from: ISODate, to: ISODate): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** null — период можно выгружать (те же правила, что проверяет сервер). */
export function rangeError(from: ISODate, to: ISODate): ExportRangeError | null {
  if (!from || !to) return "dates";
  if (to < from) return "order";
  if (daysInRange(from, to) > EXPORT_MAX_DAYS) return "tooLong";
  return null;
}
