import { CalendarPlus, RotateCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { cn } from "@/lib/cn";
import { buildDays, dayPartLabel, dayParts, formatDateLong, formatDateRelative, groupSlots, todayInTz } from "@/lib/dates";
import { localizeApiError } from "@/lib/apiErrors";
import type { ISODate, ServicePublic } from "@/types";
import { useDaySlots } from "./useDaySlots";

const PAGE = 7;
const MAX_DAYS = 28;

interface Props {
  slug: string;
  timezone: string;
  service: ServicePublic;
  date: ISODate | null;
  time: string | null;
  notice?: string | null;
  onPickDate: (d: ISODate) => void;
  onPickTime: (time: string) => void;
}

export function StepTime({ slug, timezone, service, date, time, notice, onPickDate, onPickTime }: Props) {
  const { t } = useTranslation(["client", "common"]);
  const today = useMemo(() => todayInTz(timezone), [timezone]);
  const [count, setCount] = useState(PAGE);
  const days = useMemo(() => buildDays(today, count), [today, count]);
  const { get, reload } = useDaySlots(slug, service.id, days);

  // Нет выбранной даты — берём ближайшую со свободным временем (ждём, пока загрузятся более ранние дни)
  useEffect(() => {
    if (date) return;
    for (const d of days) {
      const st = get(d);
      if (st.status === "loading") return;
      if (st.status === "ready" && st.slots.length > 0) {
        onPickDate(d);
        return;
      }
    }
  });

  // Выбранная дата вне видимого окна (вернулись назад) — раскрываем ленту до неё
  useEffect(() => {
    if (!date) return;
    for (let n = count; n < MAX_DAYS && !days.includes(date); n += PAGE) setCount(n + PAGE);
  }, [date, days, count]);

  const selected = date ? get(date) : undefined;
  const allResolved = days.every((d) => get(d).status !== "loading");
  const nothingInWindow = allResolved && days.every((d) => {
    const s = get(d);
    return s.status === "ready" && s.slots.length === 0;
  });
  const canExtend = count < MAX_DAYS;
  // Дата не выбралась сама, потому что дни не загрузились (сеть, 429, услугу скрыли): без этого скелетон висел бы вечно
  const firstError = days.map(get).find((s) => s.status === "error");
  const anyFree = days.some((d) => {
    const s = get(d);
    return s.status === "ready" && s.slots.length > 0;
  });
  const loadError = !date && allResolved && !anyFree && firstError?.status === "error" ? firstError.error : null;

  return (
    <div className="space-y-5">
      {notice && <Alert tone="danger">{notice}</Alert>}

      <div
        role="group"
        aria-label={t("time.dateLabel")}
        className="no-scrollbar -mx-4 flex scroll-px-4 snap-x gap-1.5 overflow-x-auto px-4 pb-1"
      >
        {days.map((d, i) => {
          const st = get(d);
          const parts = dayParts(d);
          const empty = st.status === "ready" && st.slots.length === 0;
          const isSel = d === date;
          return (
            <button
              key={d}
              type="button"
              disabled={empty}
              aria-pressed={isSel}
              aria-label={empty ? t("time.dayFull", { date: formatDateLong(d) }) : formatDateLong(d)}
              onClick={() => onPickDate(d)}
              className={cn(
                "flex w-[3.6rem] shrink-0 snap-start flex-col items-center rounded-lg border py-2.5 transition duration-200 active:scale-95",
                isSel ? "border-foreground bg-foreground text-surface shadow-lift" : "border-border bg-surface shadow-card",
                !isSel && !empty && "hover:-translate-y-0.5 hover:bg-muted",
                empty && "cursor-not-allowed opacity-40",
              )}
            >
              <span className={cn("text-xs", isSel ? "text-surface/75" : parts.isWeekend ? "text-danger" : "text-muted-foreground")}>
                {i === 0 ? t("common:time.today").toLowerCase() : parts.weekday}
              </span>
              <span className="text-lg font-semibold leading-tight">{parts.day}</span>
              <span className={cn("text-[11px] leading-none", isSel ? "text-surface/75" : "text-muted-foreground")}>
                {i === 0 || parts.isFirstOfMonth ? parts.month : "\u00A0"}
              </span>
              <span aria-hidden className="mt-1.5 flex h-1.5 items-center">
                {st.status === "loading" ? (
                  <span className="size-1.5 animate-pulse rounded-full bg-foreground/25" />
                ) : st.status === "ready" && st.slots.length > 0 ? (
                  <span className={cn("size-1.5 rounded-full", isSel ? "bg-brand" : "bg-foreground/70")} />
                ) : null}
              </span>
            </button>
          );
        })}
        {canExtend && (
          <button
            type="button"
            onClick={() => setCount((n) => Math.min(n + PAGE, MAX_DAYS))}
            className="flex w-[3.6rem] shrink-0 snap-start flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border text-xs text-muted-foreground transition-colors hover:bg-muted"
          >
            <CalendarPlus className="size-5" aria-hidden />
            {t("time.later")}
          </button>
        )}
        {/* padding-right у scroll-контейнера на десктопе не учитывается — без распорки последняя кнопка обрезается */}
        <span aria-hidden className="w-2.5 shrink-0" />
      </div>

      {date && <h2 className="text-xl font-semibold tracking-tight first-letter:uppercase">{formatDateRelative(date, today)}</h2>}

      {!date && !nothingInWindow && !loadError && <SlotsSkeleton />}

      {loadError && (
        <Alert
          action={
            <Button size="md" variant="outline" onClick={reload}>
              <RotateCw className="size-4" aria-hidden />
              {t("retry")}
            </Button>
          }
        >
          {loadError.status === 429 ? t("slotsRate") : `${t("slotsFailed")} ${localizeApiError(loadError)}`}
        </Alert>
      )}

      {nothingInWindow && !date && (
        <Alert tone="info" action={canExtend ? <Button size="md" variant="outline" onClick={() => setCount((n) => n + PAGE)}>{t("time.later")}</Button> : undefined}>
          {t("noSlotsAtAll")}
        </Alert>
      )}

      {date && selected?.status === "loading" && <SlotsSkeleton />}

      {date && selected?.status === "error" && (
        <Alert
          action={
            <Button size="md" variant="outline" onClick={reload}>
              <RotateCw className="size-4" aria-hidden />
              {t("retry")}
            </Button>
          }
        >
          {selected.error.status === 429 ? t("slotsRate") : localizeApiError(selected.error)}
        </Alert>
      )}

      {date && selected?.status === "ready" && selected.slots.length === 0 && (
        <Alert tone="info">{t("noSlotsOnDay")}</Alert>
      )}

      {date && selected?.status === "ready" && selected.slots.length > 0 && (
        <div className="space-y-4">
          {groupSlots(selected.slots).map(({ part, slots }) => (
            <section key={part} aria-label={dayPartLabel(part)}>
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">{dayPartLabel(part)}</h3>
              <div className="grid grid-cols-4 gap-2">
                {slots.map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={s === time}
                    onClick={() => onPickTime(s)}
                    className={cn(
                      "h-11 rounded-lg border text-[15px] tabular-nums transition duration-200 active:scale-95",
                      s === time
                        ? "animate-pop border-brand bg-brand font-semibold text-brand-foreground shadow-btn"
                        : "border-border bg-surface font-medium shadow-card hover:-translate-y-0.5 hover:bg-muted",
                    )}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function SlotsSkeleton() {
  const { t } = useTranslation("client");
  return (
    <div aria-busy="true" aria-label={t("time.loading")} className="grid grid-cols-4 gap-2">
      {Array.from({ length: 12 }, (_, i) => (
        <Skeleton key={i} className="h-11" />
      ))}
    </div>
  );
}
