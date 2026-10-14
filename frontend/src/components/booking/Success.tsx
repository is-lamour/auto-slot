import { CheckCircle2, Clock3, Copy, Phone, Share2, XCircle } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { formatClock, formatDateLong, isoToDate } from "@/lib/dates";
import { formatPhoneDisplay, formatPrice } from "@/lib/format";
import { copyText } from "@/lib/tickets";
import type { BookingPublic } from "@/types";
import { AddressLink } from "./AddressLink";
import { CalendarMenu } from "./CalendarMenu";
import { PlateBadge } from "./KzPlate";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-6 py-2">
      <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
      <dd className="text-right text-[15px] font-medium leading-snug">{children}</dd>
    </div>
  );
}

type Look = { title: string; text: string; icon: "ok" | "wait" | "off" };

function look(status: BookingPublic["status"], t: TFunction<"client">): Look {
  switch (status) {
    case "confirmed":
      return { title: t("done.confirmedTitle"), text: t("done.confirmedText"), icon: "ok" };
    case "cancelled":
      return { title: t("ticket.cancelledTitle"), text: t("ticket.cancelledText"), icon: "off" };
    case "rejected":
      return { title: t("ticket.rejectedTitle"), text: t("ticket.rejectedText"), icon: "off" };
    case "completed":
      return { title: t("ticket.completedTitle"), text: t("ticket.completedText"), icon: "ok" };
    default:
      return { title: t("done.pendingTitle"), text: t("done.pendingText"), icon: "wait" };
  }
}

/** Кнопка с двойным подтверждением: на телефоне confirm() неудобен, а случайный тап по «Отменить» дорог. */
function CancelButton({ onConfirm }: { onConfirm: () => Promise<void> }) {
  const { t } = useTranslation("client");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!asking)
    return (
      <Button variant="ghost" className="w-full text-danger" onClick={() => setAsking(true)}>
        {t("ticket.cancel")}
      </Button>
    );
  return (
    <div className="space-y-2 rounded-lg border border-danger/40 bg-danger/10 p-3">
      <p className="text-sm font-medium">{t("ticket.cancelAsk")}</p>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" size="md" disabled={busy} onClick={() => setAsking(false)}>
          {t("ticket.cancelNo")}
        </Button>
        <Button
          size="md"
          disabled={busy}
          className="bg-danger text-white"
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
            } finally {
              setBusy(false);
              setAsking(false);
            }
          }}
        >
          {busy ? t("ticket.cancelling") : t("ticket.cancelYes")}
        </Button>
      </div>
    </div>
  );
}

/** Ссылка на талон живёт только на этом устройстве (и часто — во встроенном браузере Instagram/2ГИС),
    поэтому главное действие — унести её к себе: системное «Поделиться», а где его нет — WhatsApp. */
function ShareLink({ url, text }: { url: string; text: string }) {
  const { t } = useTranslation("client");
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  return (
    <div className="space-y-2">
      {canShare ? (
        <Button
          variant="outline"
          className="w-full"
          // отказ пользователя в системном окне — не ошибка
          onClick={() => void navigator.share({ title: text, text, url }).catch(() => {})}
        >
          <Share2 className="size-4" aria-hidden />
          {t("ticket.share")}
        </Button>
      ) : (
        <a
          href={`https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg border border-border bg-surface px-5 text-base font-medium shadow-card transition-colors hover:bg-muted"
        >
          <Share2 className="size-4" aria-hidden />
          {t("ticket.shareWhatsapp")}
        </a>
      )}
      <Button
        variant="ghost"
        className="w-full"
        onClick={async () => setState((await copyText(url)) ? "copied" : "manual")}
      >
        <Copy className="size-4" aria-hidden />
        {state === "copied" ? t("ticket.copied") : t("ticket.copyLink")}
      </Button>
      {state === "manual" && (
        <input
          readOnly
          value={url}
          aria-label={t("ticket.copyManual")}
          onFocus={(e) => e.currentTarget.select()}
          className="h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm"
        />
      )}
      <p className="text-center text-xs text-muted-foreground">{t("ticket.linkHint")}</p>
    </div>
  );
}

/** Талон-подтверждение, оформленный как заказ-наряд: с перфорацией и «отрывной» частью.
    Один компонент на два экрана: «только что записались» и страница талона по ссылке. */
export function Success({
  booking,
  timezone,
  currency,
  city,
  onAgain,
  linkUrl,
  onCancel,
  againLabel,
}: {
  booking: BookingPublic;
  timezone: string;
  /** Валюта СТО для строки «Стоимость», если в записи нет своей (снимок на момент записи) */
  currency?: string;
  /** Нужен для поиска адреса в картах (если города нет в самом адресе). */
  city?: string;
  onAgain: () => void;
  againLabel?: string;
  /** Ссылка на талон — показываем кнопку «Скопировать». */
  linkUrl?: string;
  /** Передан — для активной записи доступна отмена. */
  onCancel?: () => Promise<void>;
}) {
  const { t } = useTranslation("client");
  const { title, text, icon } = look(booking.status, t);
  const active = booking.status === "pending" || booking.status === "confirmed";
  const car = booking.car_brand_model;
  const plate = booking.car_plate ?? "";
  const date = isoToDate(booking.start_time, timezone);
  const from = formatClock(booking.start_time, timezone);
  const to = formatClock(booking.end_time, timezone);

  return (
    <div className="space-y-5">
      <article className="relative animate-fade-up rounded-lg border border-border bg-surface shadow-lift">
        <div
          aria-hidden
          className={cn("h-1.5 rounded-t-lg", icon === "off" ? "bg-danger/70" : icon === "ok" ? "bg-success" : "bg-brand")}
        />
        <div className="flex items-start gap-3.5 p-5">
          <span
            aria-hidden
            className={cn(
              "flex size-11 shrink-0 animate-pop items-center justify-center rounded-full",
              icon === "ok" ? "bg-success/10 text-success" : icon === "off" ? "bg-danger/10 text-danger" : "bg-brand/20 text-foreground",
            )}
          >
            {icon === "ok" ? <CheckCircle2 className="size-6" /> : icon === "off" ? <XCircle className="size-6" /> : <Clock3 className="size-6" />}
          </span>
          <div>
            <h2 className="text-xl font-semibold leading-tight tracking-tight">{title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{text}</p>
          </div>
        </div>

        {/* перфорация */}
        <div aria-hidden className="relative">
          <div className="mx-5 border-t-2 border-dashed border-border" />
          <span className="absolute -left-px top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-border bg-background" />
          <span className="absolute -right-px top-1/2 size-5 translate-x-1/2 -translate-y-1/2 rounded-full border border-border bg-background" />
        </div>

        <dl className="divide-y divide-border/60 px-5 py-3">
          <Row label={t("rows.service")}>{booking.service_name}</Row>
          <Row label={t("rows.when")}>
            <span className="block first-letter:uppercase">{formatDateLong(date)}</span>
            {from} – {to}
          </Row>
          <Row label={t("rows.where")}>
            <AddressLink address={booking.organization_address} city={city} align="right" icon={false} className="text-right" />
          </Row>
          <Row label={t("rows.car")}>
            {car}
            {plate && (
              <>
                <br />
                <span className="mt-1.5 inline-block">
                  <PlateBadge plate={plate} />
                </span>
              </>
            )}
          </Row>
          <Row label={t("rows.price")}>{formatPrice(booking.service_price, booking.currency ?? currency)}</Row>
        </dl>
      </article>

      {/* Пока запись в силе, главное действие талона — доехать */}
      {active && <AddressLink variant="button" address={booking.organization_address} city={city} />}

      <div className={cn("grid gap-2", "grid-cols-2")}>
        <a
          href={`tel:${booking.organization_phone}`}
          className="inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-border bg-surface px-3 text-[15px] font-medium transition-colors hover:bg-muted"
          aria-label={`${t("call")} ${formatPhoneDisplay(booking.organization_phone)}`}
        >
          <Phone className="size-4" aria-hidden />
          {t("call")}
        </a>
        <CalendarMenu
          event={{
            id: booking.id,
            title: `${booking.service_name}, ${booking.organization_name}`,
            startIso: booking.start_time,
            endIso: booking.end_time,
            location: booking.organization_address,
            description: t("calendar.eventDescription", { phone: booking.organization_phone }),
          }}
        />
      </div>
      {linkUrl && (
        <ShareLink
          url={linkUrl}
          text={t("ticket.shareText", {
            org: booking.organization_name,
            service: booking.service_name,
            when: `${formatDateLong(date)}, ${from}`,
          })}
        />
      )}
      {onCancel && active && <CancelButton onConfirm={onCancel} />}
      <Button variant={active ? "ghost" : "primary"} className="w-full" onClick={onAgain}>
        {againLabel ?? t("bookAgain")}
      </Button>
    </div>
  );
}
