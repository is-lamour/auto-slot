import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import { ta } from "@/lib/adminStrings";
import { addDays, formatDateRelative } from "@/lib/dates";
import type { ISODate } from "@/types";

interface Props {
  date: ISODate;
  today: ISODate;
  onChange: (d: ISODate) => void;
}

const chip = (active: boolean) =>
  cn(
    "h-9 rounded-full border px-3.5 text-sm font-medium transition-colors",
    active ? "border-foreground bg-foreground text-surface" : "border-border bg-surface hover:bg-muted",
  );

export function DayNav({ date, today, onChange }: Props) {
  const tomorrow = addDays(today, 1);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-label={ta.bookings.prevDay}
          onClick={() => onChange(addDays(date, -1))}
          className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-border bg-surface hover:bg-muted"
        >
          <ChevronLeft className="size-5" aria-hidden />
        </button>
        <h1 className="min-w-0 text-center text-lg font-semibold first-letter:uppercase">
          {formatDateRelative(date, today)}
        </h1>
        <button
          type="button"
          aria-label={ta.bookings.nextDay}
          onClick={() => onChange(addDays(date, 1))}
          className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-border bg-surface hover:bg-muted"
        >
          <ChevronRight className="size-5" aria-hidden />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-pressed={date === today} className={chip(date === today)} onClick={() => onChange(today)}>
          {ta.bookings.today}
        </button>
        <button type="button" aria-pressed={date === tomorrow} className={chip(date === tomorrow)} onClick={() => onChange(tomorrow)}>
          {ta.bookings.tomorrow}
        </button>
        <label className="relative inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-border bg-surface px-3.5 text-sm font-medium focus-within:ring-2 focus-within:ring-foreground/30 hover:bg-muted">
          <CalendarDays className="size-4" aria-hidden />
          {ta.bookings.pickDate}
          <input
            type="date"
            aria-label={ta.bookings.pickDate}
            value={date}
            onChange={(e) => e.target.value && onChange(e.target.value)}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
        </label>
      </div>
    </div>
  );
}
