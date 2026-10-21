import { ArrowLeft, Loader2, Phone, RotateCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ApiError } from "@/api/client";
import { createBooking, invalidateSlots } from "@/api/public";
import { BottomBar } from "@/components/booking/BottomBar";
import { ClientTopBar } from "@/components/booking/ClientTopBar";
import { OrgHeader, OrgHeaderSkeleton } from "@/components/booking/OrgHeader";
import { Progress, STEPS, type Step } from "@/components/booking/Progress";
import { StepDetails, type FormErrors, type FormValues } from "@/components/booking/StepDetails";
import { StepService } from "@/components/booking/StepService";
import { StepTime } from "@/components/booking/StepTime";
import { Success } from "@/components/booking/Success";
import { ticketWhen, TicketsSheet } from "@/components/booking/TicketsSheet";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { localizeApiError } from "@/lib/apiErrors";
import { formatDateRelative, todayInTz } from "@/lib/dates";
import { formatDuration, formatPhoneDisplay, formatPrice } from "@/lib/format";
import { useColorScheme } from "@/lib/useColorScheme";
import type { TFunction } from "i18next";
import { DEFAULT_COUNTRY, isCompletePhoneFor, phoneErrorFor, toE164For } from "@/lib/phone";
import { removeTicket, saveTicket, ticketPath, ticketUrl, upcomingTickets, type StoredTicket } from "@/lib/tickets";
import { resolveTheme, themeStyle } from "@/lib/theme";
import { useTicketPolling } from "@/lib/useTicketPolling";
import type { BookingCreated, ISODate, ServicePublic } from "@/types";
import { useOrganization } from "./useOrganization";

const FORM_ID = "booking-form";
const STORAGE_KEY = "autoslot:client";
const EMPTY: FormValues = {
  name: "",
  phoneCountry: DEFAULT_COUNTRY,
  phone: "",
  car: "",
  plate: "",
  plateForeign: false,
  comment: "",
};

/* Данные водителя запоминаем на устройстве: вернувшемуся клиенту не нужно вводить всё заново. */
const loadSaved = (): FormValues => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...EMPTY, ...JSON.parse(raw), comment: "" } : EMPTY;
  } catch {
    return EMPTY;
  }
};
const saveClient = (v: FormValues) => {
  try {
    const { comment: _comment, ...rest } = v;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rest));
  } catch {
    /* приватный режим — не критично */
  }
};

function validate(v: FormValues, consent: boolean, t: TFunction<"client">): FormErrors {
  const errors: FormErrors = {};
  if (v.name.trim().length < 2) errors.name = t("errors.name");
  if (!isCompletePhoneFor(v.phoneCountry, v.phone)) errors.phone = phoneErrorFor(v.phoneCountry);
  if (v.car.trim().length < 2) errors.car = t("errors.car");
  if (!consent) errors.consent = t("consentCheck.error");
  return errors;
}

const SERVER_FIELD: Record<string, keyof FormErrors> = {
  client_name: "name",
  client_phone: "phone",
  car_brand_model: "car",
};

/** Плашка «У вас есть запись…» для вернувшегося клиента: записи помнит само устройство, без кабинета. */
function TicketBanner({ slug, timezone }: { slug: string; timezone: string }) {
  const { t } = useTranslation("client");
  const [tickets] = useState<StoredTicket[]>(() => upcomingTickets(slug));
  const [listOpen, setListOpen] = useState(false);
  const closeList = useCallback(() => setListOpen(false), []);
  const next = tickets[0];
  if (!next) return null;

  const rest = tickets.length - 1;
  return (
    <div className="mb-5 animate-fade-up space-y-3 rounded-lg border border-brand/40 bg-brand/[0.08] px-4 py-3.5 shadow-card">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm">
          {t("ticket.banner", { when: ticketWhen(next, timezone) })}
          {rest > 0 && <span className="text-muted-foreground"> {t("booking.more", { n: rest })}</span>}
        </p>
        <Link
          to={ticketPath(slug, next.token)}
          className="shrink-0 rounded-md border border-border bg-surface px-3 py-2 text-sm font-medium transition-colors hover:bg-background"
        >
          {t("ticket.open")}
        </Link>
      </div>
      {rest > 0 && (
        <button
          type="button"
          onClick={() => setListOpen(true)}
          className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm font-medium transition-colors hover:bg-background"
        >
          {t("ticket.all")} ({tickets.length})
        </button>
      )}
      {listOpen && <TicketsSheet slug={slug} timezone={timezone} tickets={tickets} onClose={closeList} />}
    </div>
  );
}

interface BookingPageProps {
  /** Что показать вместо «Такого СТО нет», если адрес не принадлежит СТО (витрина сети) */
  notFoundFallback?: ReactNode;
}

export default function BookingPage({ notFoundFallback }: BookingPageProps = {}) {
  const { t } = useTranslation("client");
  const { slug = "" } = useParams();
  const [search, setSearch] = useSearchParams();
  const navigate = useNavigate();
  // Пришли с витрины сети — над шагами показываем возврат к выбору филиала
  const fromCompany = (useLocation().state as { fromCompany?: string } | null)?.fromCompany;
  const { state, reload } = useOrganization(slug);

  const [service, setService] = useState<ServicePublic | null>(null);
  const [date, setDate] = useState<ISODate | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [form, setForm] = useState<FormValues>(loadSaved);
  const [consent, setConsent] = useState(false);
  const [trap, setTrap] = useState(""); // скрытое поле-ловушка от ботов, см. StepDetails
  const [errors, setErrors] = useState<FormErrors>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<BookingCreated | null>(null);

  // Шаг живёт в адресной строке (?s=time): системная кнопка «назад» ведёт на прошлый шаг, а не уходит со страницы
  const requested = search.get("s");
  const step: Step | "done" = result
    ? "done"
    : requested === "details" && service && date && time
      ? "details"
      : requested === "time" && service
        ? "time"
        : "service";

  // Меняем только ?s=… — остальные параметры (?brand=, ?radius= для превью темы) должны сохраняться
  const go = (s: Step, replace = false) =>
    setSearch(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("s", s);
        return next;
      },
      { replace },
    );

  const prevIdx = useRef(0);
  const dir = (() => {
    const idx = step === "done" ? 3 : STEPS.indexOf(step);
    const d = idx >= prevIdx.current ? 1 : -1;
    prevIdx.current = idx;
    return d;
  })();

  useEffect(() => {
    window.scrollTo?.({ top: 0 });
  }, [step]);

  const org = state.status === "ready" ? state.org : null;
  // Telegram СТО не привязан — заявку никто бы не увидел: вместо шагов записи показываем звонок
  const closed = org?.online_booking === false;
  useEffect(() => {
    if (org) document.title = t("booking.title", { org: org.name });
  }, [org, t]);

  // Экран «Заявка отправлена» сам станет «Вы записаны», когда мастер подтвердит
  useTicketPolling(slug, result?.manage_token, result?.status, (booking) => {
    setResult((r) => r && { ...r, ...booking });
    if (booking.status !== "confirmed") removeTicket(slug, result?.manage_token ?? ""); // отклонена / отменена — убираем из «Ваших записей»
  });

  const { resolved: colorScheme } = useColorScheme();
  const rootStyle = themeStyle(resolveTheme(org?.theme, search), colorScheme);

  // ── действия ──────────────────────────────────────────────────────────────
  const pickService = (s: ServicePublic) => {
    if (service?.id !== s.id) {
      setDate(null);
      setTime(null);
    }
    setService(s);
    setNotice(null);
    go("time");
  };

  const pickDate = (d: ISODate) => {
    if (d !== date) setTime(null);
    setDate(d);
    setNotice(null);
  };

  const submit = async () => {
    if (!service || !date || !time || submitting) return;
    const found = validate(form, consent, t);
    setErrors(found);
    setServerError(null);
    const firstBad = (["name", "phone", "car", "consent"] as const).find((k) => found[k]);
    if (firstBad) {
      const el = document.querySelector<HTMLElement>(`[name="${firstBad === "phone" ? "tel-national" : firstBad}"]`);
      el?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const booking = await createBooking(slug, {
        service_id: service.id,
        date,
        time,
        client_name: form.name.trim(),
        client_phone: toE164For(form.phoneCountry, form.phone),
        car_brand_model: form.car.trim(),
        car_plate: form.plate || null,
        comment: form.comment.trim() || null,
        consent: true,
        ...(trap ? { user_note: trap } : {}),
      });
      saveClient(form);
      saveTicket(slug, {
        token: booking.manage_token,
        start_time: booking.start_time,
        end_time: booking.end_time,
        service_name: booking.service_name,
      });
      invalidateSlots(slug, service.id, date);
      setResult(booking);
    } catch (e) {
      const err = e instanceof ApiError ? e : null;
      if (err?.status === 409 && err.code === "slot_unavailable") {
        invalidateSlots(slug, service.id, date);
        setTime(null);
        setNotice(t("slotTaken"));
        go("time", true);
      } else if (err?.code === "validation") {
        const mapped: FormErrors = {};
        for (const [field, msg] of Object.entries(err.fieldErrors)) {
          const key = SERVER_FIELD[field];
          if (key) mapped[key] = msg;
        }
        setErrors(mapped);
        setServerError(Object.keys(mapped).length ? null : localizeApiError(err));
      } else if (err?.code === "consent_required") {
        setConsent(false);
        setErrors({ consent: t("consentCheck.error") });
      } else if (err?.code === "online_booking_unavailable") {
        reload(); // СТО отключило запись, пока клиент заполнял форму: покажем заглушку со звонком
      } else if (err?.status === 429) {
        setServerError(t("errors.rate"));
      } else {
        setServerError(err ? localizeApiError(err) : t("errors.sendFailed"));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const reset = () => {
    setResult(null);
    setService(null);
    setDate(null);
    setTime(null);
    setNotice(null);
    setForm((f) => ({ ...f, comment: "" }));
    setConsent(false); // согласие — на каждую запись
    go("service", true);
  };

  // ── рендер ────────────────────────────────────────────────────────────────
  if (notFoundFallback && state.status === "error" && state.error.status === 404) return <>{notFoundFallback}</>;

  return (
    <div style={rootStyle} className="client-ui min-h-dvh">
      <div className="mx-auto flex min-h-dvh w-full max-w-[30rem] flex-col px-4">
        <ClientTopBar>
          {fromCompany && step === "service" && (
            <Link to={`/b/${encodeURIComponent(fromCompany)}`} className="font-medium text-muted-foreground hover:text-foreground">
              ← {t("company.back")}
            </Link>
          )}
        </ClientTopBar>
        {state.status === "loading" && (
          <>
            <OrgHeaderSkeleton />
            <div className="space-y-2" aria-hidden>
              <Skeleton className="h-1 w-full" />
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-[4.5rem]" />
              ))}
            </div>
          </>
        )}

        {state.status === "error" && (
          <div className="flex flex-1 flex-col justify-center gap-4 pb-16">
            {state.error.status === 404 ? (
              <>
                <h1 className="text-2xl font-semibold tracking-tight">{t("errors.notFoundTitle")}</h1>
                <p className="text-muted-foreground">{t("errors.notFoundText")}</p>
              </>
            ) : (
              <>
                <Alert>{localizeApiError(state.error)}</Alert>
                <Button variant="outline" onClick={reload}>
                  <RotateCw className="size-4" aria-hidden />
                  {t("retry")}
                </Button>
              </>
            )}
          </div>
        )}

        {org && closed && (
          <>
            <OrgHeader org={org} />
            <main className="flex-1 space-y-4 pb-6">
              <TicketBanner slug={slug} timezone={org.timezone} />
              <Alert tone="info">{t("bookingClosed")}</Alert>
              <a
                href={`tel:${org.phone}`}
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-brand font-semibold text-brand-foreground hover:brightness-95"
              >
                <Phone className="size-4" aria-hidden />
                {t("call")} {formatPhoneDisplay(org.phone)}
              </a>
            </main>
          </>
        )}

        {org && !closed && (
          <>
            <OrgHeader org={org} />
            {step !== "done" && <Progress current={step} />}

            <main
              key={step}
              style={{ ["--step-from" as string]: `${dir * 14}px` }}
              className="flex-1 animate-step-in pb-6"
            >
              {step !== "service" && step !== "done" && (
                <button
                  type="button"
                  onClick={() => navigate(-1)}
                  className="-ml-2 mb-3 flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <ArrowLeft className="size-4" aria-hidden />
                  {t("back")}
                </button>
              )}

              {step === "service" && (
                <>
                  <TicketBanner slug={slug} timezone={org.timezone} />
                  <h2 className="mb-3.5 text-xl font-semibold tracking-tight">{t("titles.service")}</h2>
                  <StepService services={org.services} currency={org.currency} selectedId={service?.id} onSelect={pickService} />
                </>
              )}

              {step === "time" && service && (
                <>
                  <h2 className="sr-only">{t("titles.time")}</h2>
                  <StepTime
                    slug={org.slug}
                    timezone={org.timezone}
                    service={service}
                    date={date}
                    time={time}
                    notice={notice}
                    onPickDate={pickDate}
                    onPickTime={(v) => {
                      setTime(v);
                      setNotice(null);
                    }}
                  />
                </>
              )}

              {step === "details" && service && date && time && (
                <>
                  <h2 className="mb-3.5 text-xl font-semibold tracking-tight">{t("titles.details")}</h2>
                  <div className="space-y-4">
                    {serverError && <Alert>{serverError}</Alert>}
                    <StepDetails
                      id={FORM_ID}
                      values={form}
                      errors={errors}
                      consent={consent}
                      onConsent={(checked) => {
                        setConsent(checked);
                        if (checked) setErrors(({ consent: _c, ...rest }) => rest);
                      }}
                      service={service}
                      currency={org.currency}
                      date={date}
                      time={time}
                      autoConfirm={org.auto_confirm}
                      trap={trap}
                      onTrap={setTrap}
                      onChange={(patch) => {
                        setForm((f) => ({ ...f, ...patch }));
                        const cleared = Object.keys(patch).map((k) => (k === "phone" ? "phone" : k)) as (keyof FormErrors)[];
                        setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !cleared.includes(k as keyof FormErrors))));
                      }}
                      onEditTime={() => navigate(-1)}
                      onSubmit={submit}
                    />
                  </div>
                </>
              )}

              {step === "done" && result && (
                <Success
                  booking={result}
                  timezone={org.timezone}
                  currency={org.currency}
                  city={org.city}
                  linkUrl={ticketUrl(slug, result.manage_token)}
                  onAgain={reset}
                />
              )}
            </main>

            {step === "service" && service && (
              <BottomBar
                summary={
                  <>
                    <p className="truncate text-sm font-medium">{service.name}</p>
                    <p className="text-sm text-muted-foreground">
                      {formatDuration(service.duration_minutes)}, {formatPrice(service.price, org.currency)}
                    </p>
                  </>
                }
              >
                <Button className="min-w-32" onClick={() => go("time")}>
                  {t("next")}
                </Button>
              </BottomBar>
            )}

            {step === "time" && service && (
              <BottomBar
                summary={
                  date && time ? (
                    <>
                      <p className="truncate text-sm font-medium first-letter:uppercase">{formatDateRelative(date, todayInTz(org.timezone))}</p>
                      <p className="text-sm text-muted-foreground">{t("booking.at", { time })}</p>
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">{t("booking.pickDateTime")}</p>
                  )
                }
              >
                <Button className="min-w-32" disabled={!date || !time} onClick={() => go("details")}>
                  {t("next")}
                </Button>
              </BottomBar>
            )}

            {step === "details" && service && (
              <BottomBar
                summary={
                  <>
                    <p className="text-xs text-muted-foreground">{t("booking.payOnSite")}</p>
                    <p className="text-lg font-semibold leading-tight">{formatPrice(service.price, org.currency)}</p>
                  </>
                }
              >
                <Button type="submit" form={FORM_ID} className="min-w-40" disabled={submitting}>
                  {submitting ? (
                    <>
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                      {t("submitting")}
                    </>
                  ) : (
                    t("submit")
                  )}
                </Button>
              </BottomBar>
            )}
          </>
        )}
      </div>
    </div>
  );
}
