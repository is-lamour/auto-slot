import { Car, MessageSquare, Phone } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { hasPermission } from "@/lib/adminAccess";
import { useTa } from "@/lib/useTa";
import { formatClock } from "@/lib/dates";
import { formatPhoneDisplay, formatPrice } from "@/lib/format";
import type { AdminBooking, BookingStatus } from "@/types";
import { formatPlate } from "@/components/booking/KzPlate";
import { useAdminSessionOptional } from "@/pages/admin/AdminLayout";
import { StatusBadge } from "./StatusBadge";

interface Props {
  booking: AdminBooking;
  timezone: string;
  currency?: string;
  busy: boolean;
  error?: string;
  onStatus: (status: BookingStatus) => void;
}

type Destructive = "cancelled" | "rejected";

export function BookingCard({ booking: b, timezone, currency, busy, error, onStatus }: Props) {
  const ta = useTa();
  // Необратимые действия — с подтверждением в карточке (случайный тап по телефону не должен отменять запись)
  const [asking, setAsking] = useState<Destructive | null>(null);
  // Вне кабинета (истории в тестах) ограничений нет; в кабинете кнопки зависят от прав: подтвердить/завершить —
  // bookings:write, отменить/отклонить — bookings:cancel. Сервер всё равно проверит
  const session = useAdminSessionOptional();
  const canWrite = !session || hasPermission(session, "bookings:write");
  const canCancel = !session || hasPermission(session, "bookings:cancel");

  const closed = b.status === "cancelled" || b.status === "rejected" || b.status === "completed";
  const primaryRaw: { status: BookingStatus; label: string } | null =
    b.status === "pending"
      ? { status: "confirmed", label: ta.actions.confirm }
      : b.status === "confirmed"
        ? { status: "completed", label: ta.actions.complete }
        : null;
  const destructiveRaw: { status: Destructive; label: string; ask: string } | null =
    b.status === "pending"
      ? { status: "rejected", label: ta.actions.reject, ask: ta.actions.rejectAsk }
      : b.status === "confirmed"
        ? { status: "cancelled", label: ta.actions.cancel, ask: ta.actions.cancelAsk }
        : null;
  const primary = canWrite ? primaryRaw : null;
  const destructive = canCancel ? destructiveRaw : null;

  return (
    <article
      aria-label={`${formatClock(b.start_time, timezone)} ${b.client_name}`}
      className={`rounded-lg border border-border bg-surface p-4 ${closed ? "opacity-70" : ""}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-lg font-semibold leading-tight">
            {formatClock(b.start_time, timezone)}–{formatClock(b.end_time, timezone)}
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {b.service.name}, {formatPrice(b.service.price, b.currency ?? currency)}
          </p>
        </div>
        <StatusBadge status={b.status} />
      </div>

      <dl className="mt-3 space-y-1.5 text-[15px]">
        <div className="flex items-center gap-2">
          <dt className="sr-only">{ta.card.client}</dt>
          <dd className="font-medium">{b.client_name}</dd>
          <dd className="text-xs text-muted-foreground">· {b.source === "manual_admin" ? ta.bookings.manual : ta.bookings.fromWidget}</dd>
        </div>
        {/* Телефона и авто может не быть у записи мастера (клиент «с улицы») */}
        {b.client_phone && b.client_phone_hidden ? (
          // Нет права clients:view_phone: сервер прислал маску, звонить и писать некуда
          <div>
            <dt className="sr-only">{ta.card.phone}</dt>
            <dd className="inline-flex items-center gap-2 text-muted-foreground" title={ta.phoneHidden}>
              <Phone className="size-4" aria-hidden />
              {b.client_phone}
              <span className="text-xs">({ta.phoneHidden.toLowerCase()})</span>
            </dd>
          </div>
        ) : (
          b.client_phone && (
            <div>
              <dt className="sr-only">{ta.card.phone}</dt>
              <dd>
                <a href={`tel:${b.client_phone}`} className="inline-flex items-center gap-2 underline-offset-2 hover:underline">
                  <Phone className="size-4 text-muted-foreground" aria-hidden />
                  {formatPhoneDisplay(b.client_phone)}
                </a>
              </dd>
            </div>
          )
        )}
        {(b.car_brand_model || b.car_plate) && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <dt className="sr-only">{ta.card.car}</dt>
            <dd className="inline-flex items-center gap-2">
              <Car className="size-4 text-muted-foreground" aria-hidden />
              {b.car_brand_model}
            </dd>
            {b.car_plate && (
              <dd className="rounded-sm border border-foreground/60 bg-white px-1.5 py-0.5 text-xs font-semibold tracking-wide text-[#1b1e22]">
                {formatPlate(b.car_plate)}
              </dd>
            )}
          </div>
        )}
        {b.comment && (
          <div className="flex items-start gap-2 text-sm text-muted-foreground">
            <dt className="sr-only">{ta.card.comment}</dt>
            <MessageSquare className="mt-0.5 size-4 shrink-0" aria-hidden />
            <dd>{b.comment}</dd>
          </div>
        )}
      </dl>

      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}

      {(primary || destructive) && (
        <div className="mt-4">
          {asking && destructive ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 text-sm font-medium">{destructive.ask}</span>
              <Button size="md" variant="outline" disabled={busy} onClick={() => onStatus(asking)}>
                {ta.actions.yes}
              </Button>
              <Button size="md" variant="ghost" disabled={busy} onClick={() => setAsking(null)}>
                {ta.actions.no}
              </Button>
            </div>
          ) : (
            <div className="flex gap-2">
              {primary && (
                <Button size="md" className="flex-1" disabled={busy} onClick={() => onStatus(primary.status)}>
                  {primary.label}
                </Button>
              )}
              {destructive && (
                <Button
                  size="md"
                  variant="outline"
                  className={primary ? "" : "flex-1"}
                  disabled={busy}
                  onClick={() => setAsking(destructive.status)}
                >
                  {destructive.label}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
