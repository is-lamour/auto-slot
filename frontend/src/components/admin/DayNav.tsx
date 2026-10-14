import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useRef } from "react";
import { cn } from "@/lib/cn";
import { useTa } from "@/lib/useTa";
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
  const ta = useTa();
  const tomorrow = addDays(today, 1);
  const inputRef = useRef<HTMLInputElement>(null);

  const openPicker = () => {
    const input = inputRef.current;
    if (!input) return;
    try {
      input.showPicker();
    } catch {
      // Нет showPicker (старый WebView, Safari < 16) или браузер отказал: открываем штатным способом
      input.focus();
      input.click();
    }
  };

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
        {/* Chrome/Edge на десктопе открывают календарь, только если попасть по иконке внутри невидимого input:
            клик по остальной его площади ничего не делает. Поэтому кнопка сама зовёт showPicker() */}
        <span className="relative inline-flex">
          <button
            type="button"
            className={chip(false) + " inline-flex items-center gap-2 focus-visible:ring-2 focus-visible:ring-foreground/30"}
            onClick={openPicker}
          >
            <CalendarDays className="size-4" aria-hidden />
            {ta.bookings.pickDate}
          </button>
          <input
            ref={inputRef}
            type="date"
            tabIndex={-1}
            aria-label={ta.bookings.pickDate}
            value={date}
            onChange={(e) => e.target.value && onChange(e.target.value)}
            className="pointer-events-none absolute inset-0 size-full opacity-0"
          />
        </span>
      </div>
    </div>
  );
}
