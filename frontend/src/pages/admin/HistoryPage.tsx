import { FileSpreadsheet } from "lucide-react";
import { useMemo, useState } from "react";
import { listBookings } from "@/api/admin";
import { BookingCard } from "@/components/admin/BookingCard";
import { BookingsTabs } from "@/components/admin/BookingsTabs";
import { ExportBookingsModal } from "@/components/admin/ExportBookingsModal";
import { ResourceGate } from "@/components/admin/ResourceGate";
import { Button } from "@/components/ui/Button";
import { useTa } from "@/lib/useTa";
import { cn } from "@/lib/cn";
import { addDays, formatDateLong, isoToDate, todayInTz } from "@/lib/dates";
import { useResource } from "@/lib/useResource";
import type { AdminBooking, BookingStatus, ISODate } from "@/types";
import { useAdminOrg } from "./AdminLayout";

const HISTORY_DAYS = 30;
const CLOSED_STATUSES: BookingStatus[] = ["completed", "cancelled", "rejected"];
type Filter = "all" | "completed" | "cancelled" | "rejected";
const FILTERS: Filter[] = ["all", "completed", "cancelled", "rejected"];

const noop = () => {};

function HistoryList({ bookings, timezone, currency }: { bookings: AdminBooking[]; timezone: string; currency?: string }) {
  const ta = useTa();
  const t = ta.history;
  const [filter, setFilter] = useState<Filter>("all");

  const count = (s: BookingStatus) => bookings.filter((b) => b.status === s).length;
  const shown = filter === "all" ? bookings : bookings.filter((b) => b.status === filter);

  // По дням, свежие сверху; внутри дня — по времени визита
  const days = useMemo(() => {
    const byDay = new Map<ISODate, AdminBooking[]>();
    for (const b of shown) {
      const d = isoToDate(b.start_time, timezone);
      byDay.set(d, [...(byDay.get(d) ?? []), b]);
    }
    return [...byDay.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([day, items]) => ({ day, items: items.sort((a, b) => a.start_time.localeCompare(b.start_time)) }));
  }, [shown, timezone]);

  return (
    <>
      <div className="space-y-2">
        <div role="group" aria-label={t.filtersLabel} className="flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={cn(
                "h-10 rounded-full border px-4 text-sm font-medium transition-colors",
                filter === f ? "border-brand bg-brand text-brand-foreground" : "border-border bg-surface hover:bg-muted",
              )}
            >
              {t.filters[f]}
            </button>
          ))}
        </div>
        <p data-testid="history-count" className="text-sm font-medium">
          {t.visits(shown.length)}
        </p>
        <p className="text-sm text-muted-foreground">{t.summary(count("completed"), count("cancelled"), count("rejected"))}</p>
      </div>

      {days.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-8 text-center">
          <p className="font-medium">{t.empty}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t.emptyHint}</p>
        </div>
      ) : (
        days.map(({ day, items }) => (
          <section key={day} aria-label={formatDateLong(day)} className="space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground first-letter:uppercase">
              {formatDateLong(day)}
            </h2>
            {items.map((b) => (
              <BookingCard key={b.id} booking={b} timezone={timezone} currency={currency} busy={false} onStatus={noop} />
            ))}
          </section>
        ))
      )}
    </>
  );
}

/** История: завершённые, отменённые и отклонённые записи за последние 30 дней (включая сегодня). */
export default function HistoryPage() {
  const ta = useTa();
  const t = ta.history;
  const org = useAdminOrg();
  const { from, to } = useMemo(() => {
    const today = todayInTz(org.timezone);
    return { from: addDays(today, -(HISTORY_DAYS - 1)), to: today };
  }, [org.timezone]);
  const { state, reload } = useResource(() => listBookings(from, to, CLOSED_STATUSES));
  const [exporting, setExporting] = useState(false);

  return (
    <div className="space-y-5 pb-8">
      <BookingsTabs />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t.title}</h1>
        <Button variant="outline" size="md" onClick={() => setExporting(true)}>
          <FileSpreadsheet className="size-4" aria-hidden />
          {t.export.button}
        </Button>
      </div>
      {exporting && <ExportBookingsModal timezone={org.timezone} onClose={() => setExporting(false)} />}
      <ResourceGate state={state} onRetry={reload}>
        {(bookings) => <HistoryList bookings={bookings} timezone={org.timezone} currency={org.currency} />}
      </ResourceGate>
    </div>
  );
}
