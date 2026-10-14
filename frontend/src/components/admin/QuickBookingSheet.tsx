import { X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createQuickBooking } from "@/api/admin";
import { ApiError } from "@/api/client";
import { PlateField } from "@/components/booking/KzPlate";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input, inputClass } from "@/components/ui/Field";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { useTa } from "@/lib/useTa";
import { formatClock } from "@/lib/dates";
import { formatDuration, formatPrice } from "@/lib/format";
import { DEFAULT_COUNTRY, isCompletePhoneFor, phoneErrorFor, toE164For, type CountryId } from "@/lib/phone";
import type { AdminBay, AdminBooking, AdminService, ISODate } from "@/types";


interface Props {
  timezone: string;
  currency?: string;
  today: ISODate;
  /** День, открытый на экране, — по умолчанию запись создаётся на него */
  defaultDate: ISODate;
  bays: AdminBay[];
  services: AdminService[];
  onClose: () => void;
  onCreated: (booking: AdminBooking, date: ISODate) => void;
}

type Errors = Partial<Record<"service" | "date" | "time" | "name" | "phone" | "car", string>>;

/** Ближайшие полчаса от текущего момента (для «сегодня»), иначе утро. */
export function suggestTime(date: ISODate, today: ISODate, timezone: string, now: Date = new Date()): string {
  if (date !== today) return "09:00";
  const [h, m] = formatClock(now.toISOString(), timezone).split(":").map(Number);
  const total = Math.min(Math.floor((h * 60 + m) / 30) * 30 + 30, 23 * 60 + 30); // следующий «ровный» получас
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

// поле формы на бэкенде → поле формы здесь
const SERVER_FIELD: Record<string, keyof Errors> = {
  service_id: "service",
  date: "date",
  time: "time",
  client_name: "name",
  client_phone: "phone",
  car_brand_model: "car",
};

export function QuickBookingSheet({ timezone, currency, today, defaultDate, bays, services, onClose, onCreated }: Props) {
  const ta = useTa();
  const q = ta.quick;
  const [bayId, setBayId] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [date, setDate] = useState<ISODate>(defaultDate < today ? today : defaultDate);
  const [time, setTime] = useState(() => suggestTime(defaultDate < today ? today : defaultDate, today, timezone));
  const [name, setName] = useState("");
  const [phoneCountry, setPhoneCountry] = useState<CountryId>(DEFAULT_COUNTRY);
  const [phone, setPhone] = useState("");
  const [car, setCar] = useState("");
  const [plate, setPlate] = useState("");
  const [plateForeign, setPlateForeign] = useState(false);
  const [comment, setComment] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const firstField = useRef<HTMLSelectElement>(null);

  const service = useMemo(() => services.find((s) => s.id === serviceId), [services, serviceId]);

  useEffect(() => {
    firstField.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden"; // фон под шторкой не прокручивается
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const validate = (): Errors => {
    const e: Errors = {};
    if (!serviceId) e.service = q.errors.service;
    if (!date) e.date = q.errors.date;
    if (!/^\d{2}:\d{2}$/.test(time)) e.time = q.errors.time;
    // Клиента можно не заполнять вовсе; начатое поле проверяем как обычно
    if (name.trim() && name.trim().length < 2) e.name = q.errors.name;
    if (phone && !isCompletePhoneFor(phoneCountry, phone)) e.phone = phoneCountry === "kz" ? q.errors.phone : phoneErrorFor(phoneCountry);
    if (car.trim() && car.trim().length < 2) e.car = q.errors.car;
    return e;
  };

  const submit = async () => {
    if (submitting) return;
    const found = validate();
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length) return;

    setSubmitting(true);
    try {
      const booking = await createQuickBooking({
        service_id: serviceId,
        date,
        time,
        work_bay_id: bayId || null,
        // Пустое имя сервер заменит на «Клиент с улицы»
        client_name: name.trim() || null,
        client_phone: phone ? toE164For(phoneCountry, phone) : null,
        car_brand_model: car.trim() || null,
        car_plate: plate || null,
        comment: comment.trim() || null,
      });
      onCreated(booking, date);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return; // сессия сброшена — layout уведёт на вход
      if (err instanceof ApiError && err.code === "validation") {
        const mapped: Errors = {};
        for (const [field, msg] of Object.entries(err.fieldErrors)) {
          const key = SERVER_FIELD[field];
          if (key) mapped[key] = msg;
        }
        setErrors(mapped);
        if (!Object.keys(mapped).length) setFormError(err.message);
      } else if (err instanceof ApiError && err.code === "slot_unavailable") {
        setFormError(q.slotTaken);
      } else {
        setFormError(err instanceof ApiError ? err.message : q.createFailed);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const noResources = services.length === 0 || bays.length === 0;

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-foreground/50 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-title"
        className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-2xl bg-background shadow-xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <h2 id="quick-title" className="text-lg font-semibold">
            {q.title}
          </h2>
          <button
            type="button"
            aria-label={q.close}
            onClick={onClose}
            className="flex size-10 items-center justify-center rounded-md hover:bg-muted"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>

        <form
          id="quick-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          className="flex-1 space-y-4 overflow-y-auto px-4 py-4"
        >
          {services.length === 0 && <Alert tone="info">{q.noServices}</Alert>}
          {bays.length === 0 && <Alert tone="info">{q.noBays}</Alert>}
          {formError && <Alert>{formError}</Alert>}

          <Field label={q.service} error={errors.service}>
            {({ id, describedBy, invalid }) => (
              <select
                id={id}
                ref={firstField}
                aria-describedby={describedBy}
                aria-invalid={invalid || undefined}
                className={inputClass(invalid)}
                value={serviceId}
                onChange={(e) => setServiceId(e.target.value)}
              >
                <option value="">{q.servicePlaceholder}</option>
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {formatDuration(s.duration_minutes)} · {formatPrice(s.price, currency)}
                  </option>
                ))}
              </select>
            )}
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label={q.date} error={errors.date}>
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  type="date"
                  min={today}
                  aria-describedby={describedBy}
                  invalid={invalid}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              )}
            </Field>
            <Field label={q.time} error={errors.time}>
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  type="time"
                  step={300}
                  aria-describedby={describedBy}
                  invalid={invalid}
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                />
              )}
            </Field>
          </div>

          <Field label={q.bay}>
            {({ id }) => (
              <select id={id} className={inputClass()} value={bayId} onChange={(e) => setBayId(e.target.value)}>
                <option value="">{q.anyBay}</option>
                {bays.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
          </Field>

          {/* Всё, что ниже, необязательно: клиента «с улицы» записывают одной услугой и временем */}
          <div className="border-t border-border pt-4">
            <p className="font-semibold">{q.clientTitle}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">{q.clientHint}</p>
          </div>

          <Field label={q.name} error={errors.name}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                autoComplete="off"
                placeholder={q.namePlaceholder}
                aria-describedby={describedBy}
                invalid={invalid}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>

          <Field label={q.phone} error={errors.phone}>
            {({ id, describedBy, invalid }) => (
              <PhoneInput
                id={id}
                describedBy={describedBy}
                invalid={invalid}
                country={phoneCountry}
                digits={phone}
                onChange={({ country, digits }) => {
                  setPhoneCountry(country);
                  setPhone(digits);
                }}
              />
            )}
          </Field>

          <Field label={q.car} error={errors.car}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                autoComplete="off"
                placeholder={q.carPlaceholder}
                aria-describedby={describedBy}
                invalid={invalid}
                value={car}
                onChange={(e) => setCar(e.target.value)}
              />
            )}
          </Field>

          <Field label={q.plate}>
            {({ id }) => (
              <PlateField
                id={id}
                value={plate}
                foreign={plateForeign}
                onChange={({ plate: next, foreign }) => {
                  setPlate(next);
                  setPlateForeign(foreign);
                }}
              />
            )}
          </Field>

          <Field label={q.comment}>
            {({ id }) => (
              <textarea
                id={id}
                rows={2}
                maxLength={500}
                placeholder={q.commentPlaceholder}
                className={`${inputClass()} h-auto resize-none py-3`}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            )}
          </Field>

          <p className="text-sm text-muted-foreground">{q.note}</p>
        </form>

        <div className="border-t border-border px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
          <Button type="submit" form="quick-form" className="w-full" disabled={submitting || noResources}>
            {submitting ? q.submitting : service ? `${q.submit} · ${formatDuration(service.duration_minutes)}` : q.submit}
          </Button>
        </div>
      </div>
    </div>
  );
}
