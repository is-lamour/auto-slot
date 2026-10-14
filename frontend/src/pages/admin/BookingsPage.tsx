import { Plus, RotateCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { listBays, listBookings, listServices, updateBookingStatus } from "@/api/admin";
import { ApiError } from "@/api/client";
import { BookingCard } from "@/components/admin/BookingCard";
import { BookingsTabs } from "@/components/admin/BookingsTabs";
import { DayNav } from "@/components/admin/DayNav";
import { QuickBookingSheet } from "@/components/admin/QuickBookingSheet";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { hasPermission } from "@/lib/adminAccess";
import { useTa } from "@/lib/useTa";
import { todayInTz } from "@/lib/dates";
import type { AdminBay, AdminBooking, AdminService, BookingStatus, ISODate } from "@/types";
import { useAdminOrg, useAdminSessionOptional } from "./AdminLayout";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLOSED: BookingStatus[] = ["cancelled", "rejected"];

type Load =
  | { status: "loading" }
  | { status: "ready"; bookings: AdminBooking[] }
  | { status: "error"; error: ApiError };

export default function BookingsPage() {
  const ta = useTa();
  const org = useAdminOrg();
  const session = useAdminSessionOptional();
  const canCreate = !session || hasPermission(session, "bookings:write"); // быстрая запись — право записи
  const today = useMemo(() => todayInTz(org.timezone), [org.timezone]);
  const [params, setParams] = useSearchParams();
  const rawDate = params.get("d");
  const date: ISODate = rawDate && ISO_DATE.test(rawDate) ? rawDate : today;

  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [bays, setBays] = useState<AdminBay[]>([]);
  const [services, setServices] = useState<AdminService[]>([]);
  const [refsError, setRefsError] = useState<string | null>(null);
  const [showClosed, setShowClosed] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});
  const loadedDate = useRef<ISODate | null>(null);

  const setDate = useCallback(
    (d: ISODate) => setParams(d === today ? {} : { d }, { replace: true }),
    [setParams, today],
  );

  // Записи выбранного дня. Устаревший ответ (быстро листали дни) отбрасываем.
  useEffect(() => {
    let alive = true;
    // Перезагрузка того же дня идёт «тихо»: список и сообщения в карточках не мигают скелетоном
    const sameDay = loadedDate.current === date;
    loadedDate.current = date;
    if (!sameDay) {
      setLoad({ status: "loading" });
      setCardErrors({});
    }
    listBookings(date, date)
      .then((bookings) => alive && setLoad({ status: "ready", bookings }))
      .catch((error: ApiError) => alive && setLoad({ status: "error", error }));
    return () => {
      alive = false;
    };
  }, [date, reloadKey]);

  // Посты и услуги нужны и для сетки (пустые посты), и для формы быстрой записи
  useEffect(() => {
    let alive = true;
    Promise.all([listBays(), listServices()])
      .then(([b, s]) => {
        if (!alive) return;
        setBays(b.filter((x) => x.is_active).sort((a, c) => a.sort_order - c.sort_order || a.name.localeCompare(c.name)));
        setServices(s.filter((x) => x.is_active));
      })
      .catch((e: ApiError) => alive && setRefsError(e.message));
    return () => {
      alive = false;
    };
  }, []);

  const onStatus = async (booking: AdminBooking, status: BookingStatus) => {
    setBusyId(booking.id);
    setCardErrors((e) => ({ ...e, [booking.id]: "" }));
    try {
      const updated = await updateBookingStatus(booking.id, status);
      setLoad((l) =>
        l.status === "ready" ? { status: "ready", bookings: l.bookings.map((b) => (b.id === updated.id ? updated : b)) } : l,
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      if (err instanceof ApiError && err.code === "invalid_transition") {
        // Статус уже поменяли (бот, другой экран) — показываем актуальное состояние
        setCardErrors((e) => ({ ...e, [booking.id]: ta.actions.stale }));
        setReloadKey((n) => n + 1);
      } else {
        setCardErrors((e) => ({ ...e, [booking.id]: err instanceof ApiError ? err.message : ta.actions.failed }));
      }
    } finally {
      setBusyId(null);
    }
  };

  const closeSheet = useCallback(() => setSheetOpen(false), []);
  const onCreated = useCallback(
    (_booking: AdminBooking, createdDate: ISODate) => {
      setSheetOpen(false);
      if (createdDate === date) setReloadKey((n) => n + 1);
      else setDate(createdDate); // запись на другой день — переходим к ней, чтобы мастер её увидел
    },
    [date, setDate],
  );

  const bookings = load.status === "ready" ? load.bookings : [];
  const closedCount = bookings.filter((b) => CLOSED.includes(b.status)).length;
  const visible = showClosed ? bookings : bookings.filter((b) => !CLOSED.includes(b.status));
  const activeCount = bookings.filter((b) => b.status === "pending" || b.status === "confirmed").length;

  // Группы по постам: активные посты (в т.ч. пустые) + архивные, если на них есть записи
  const groups = useMemo(() => {
    const byBay = new Map<string, { bay: { id: string; name: string }; items: AdminBooking[] }>();
    for (const bay of bays) byBay.set(bay.id, { bay, items: [] });
    for (const b of visible) {
      const g = byBay.get(b.work_bay.id) ?? { bay: b.work_bay, items: [] };
      g.items.push(b);
      byBay.set(b.work_bay.id, g);
    }
    for (const g of byBay.values()) g.items.sort((a, c) => a.start_time.localeCompare(c.start_time));
    return [...byBay.values()];
  }, [bays, visible]);

  return (
    <div className="space-y-5 pb-[calc(5rem+env(safe-area-inset-bottom))]">
      <BookingsTabs />
      <DayNav date={date} today={today} onChange={setDate} />

      {load.status === "loading" && (
        <div aria-busy="true" aria-label={ta.bookings.loading} className="space-y-3">
          <Skeleton className="h-6 w-32" />
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
        </div>
      )}

      {load.status === "error" && load.error.status !== 401 && (
        <Alert
          action={
            <Button size="md" variant="outline" onClick={() => setReloadKey((n) => n + 1)}>
              <RotateCw className="size-4" aria-hidden />
              {ta.bookings.retry}
            </Button>
          }
        >
          {ta.bookings.loadFailed}: {load.error.message}
        </Alert>
      )}

      {load.status === "ready" && (
        <>
          <p className="text-sm text-muted-foreground">{ta.bookings.summary(activeCount)}</p>

          {visible.length === 0 && (
            <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center">
              <p className="font-medium">{ta.bookings.empty}</p>
              <p className="mt-1 text-sm text-muted-foreground">{ta.bookings.emptyHint}</p>
            </div>
          )}

          {groups.map(({ bay, items }) =>
            // Пост без записей показываем, только если день не пустой целиком: иначе хватает заглушки выше
            items.length === 0 && visible.length === 0 ? null : (
              <section key={bay.id} aria-label={bay.name} className="space-y-3">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{bay.name}</h2>
                {items.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">
                    {ta.bookings.bayFree}
                  </p>
                ) : (
                  items.map((b) => (
                    <BookingCard
                      key={b.id}
                      booking={b}
                      timezone={org.timezone}
                      currency={org.currency}
                      busy={busyId === b.id}
                      error={cardErrors[b.id] || undefined}
                      onStatus={(s) => void onStatus(b, s)}
                    />
                  ))
                )}
              </section>
            ),
          )}

          {closedCount > 0 && (
            <button
              type="button"
              onClick={() => setShowClosed((v) => !v)}
              className="text-sm font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground"
            >
              {showClosed ? ta.bookings.hideClosed : ta.bookings.showClosed(closedCount)}
            </button>
          )}
        </>
      )}

      {refsError && <Alert tone="info">{ta.quick.loadFailed}: {refsError}</Alert>}

      {canCreate && (
      <button
        type="button"
        onClick={() => setSheetOpen(true)}
        className="fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] right-4 z-30 flex h-14 items-center gap-2 rounded-full bg-brand px-5 text-base font-semibold text-brand-foreground shadow-lg transition-[filter] hover:brightness-95 active:brightness-90"
      >
        <Plus className="size-5" aria-hidden />
        {ta.bookings.add}
      </button>
      )}

      {sheetOpen && (
        <QuickBookingSheet
          timezone={org.timezone}
          currency={org.currency}
          today={today}
          defaultDate={date}
          bays={bays}
          services={services}
          onClose={closeSheet}
          onCreated={onCreated}
        />
      )}
    </div>
  );
}
