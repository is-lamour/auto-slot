import { addDays } from "@/lib/dates";

/** Тело ответа GET /slots/range для мока fetch: слоты каждого дня даёт slotsFor. */
export function rangeBody(url: URL, slotsFor: (date: string) => string[], timezone = "Asia/Almaty") {
  const from = url.searchParams.get("from") ?? "";
  const days = Number(url.searchParams.get("days") ?? 7);
  return {
    service_id: url.searchParams.get("service_id"),
    timezone,
    days: Array.from({ length: days }, (_, i) => {
      const date = addDays(from, i);
      return { date, slots: slotsFor(date) };
    }),
  };
}
