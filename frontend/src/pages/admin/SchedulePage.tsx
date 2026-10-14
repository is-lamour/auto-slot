import { Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createException, deleteException, getSchedule, saveSchedule } from "@/api/admin";
import type { ApiError } from "@/api/client";
import { PageHeader, ResourceGate } from "@/components/admin/ResourceGate";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input, inputClass } from "@/components/ui/Field";
import { useTa } from "@/lib/useTa";
import { formatDateShort, todayInTz } from "@/lib/dates";
import { DEFAULT_END, DEFAULT_START, toDay, toDraft, validateDay, type DayDraft } from "@/lib/schedule";
import { useResource } from "@/lib/useResource";
import type { AdminSchedule, ScheduleException } from "@/types";
import { useAdminOrg } from "./AdminLayout";


const TimeInput = ({ label, value, onChange, invalid }: { label: string; value: string; onChange: (v: string) => void; invalid?: boolean }) => (
  <input
    type="time"
    step={300}
    aria-label={label}
    aria-invalid={invalid || undefined}
    className={`${inputClass(invalid)} min-w-0`}
    value={value}
    onChange={(e) => onChange(e.target.value)}
  />
);

function DayEditor({ day, onChange }: { day: DayDraft; onChange: (d: DayDraft) => void }) {
  const ta = useTa();
  const t = ta.schedule;
  const name = t.days[day.day_of_week];
  const errors = useMemo(() => validateDay(day, t.errors), [day]);
  const setBreak = (i: number, patch: Partial<{ start: string; end: string }>) =>
    onChange({ ...day, breaks: day.breaks.map((b, j) => (j === i ? { ...b, ...patch } : b)) });

  return (
    <li className="rounded-lg border border-border bg-surface p-3.5" aria-label={name}>
      <div className="flex items-center justify-between gap-3">
        <p className="font-medium">{name}</p>
        <label className="flex min-h-10 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-5 accent-[hsl(var(--brand))]"
            checked={day.is_day_off}
            onChange={(e) => onChange({ ...day, is_day_off: e.target.checked })}
            aria-label={`${t.dayOff}: ${name}`}
          />
          {t.dayOff}
        </label>
      </div>

      {!day.is_day_off && (
        <div className="mt-3 space-y-3">
          <div>
            <p className="mb-1.5 text-sm text-muted-foreground">{t.hours}</p>
            <div className="grid grid-cols-2 gap-3">
              <TimeInput label={`${t.from} · ${name}`} value={day.start} invalid={!!errors?.hours} onChange={(v) => onChange({ ...day, start: v })} />
              <TimeInput label={`${t.to} · ${name}`} value={day.end} invalid={!!errors?.hours} onChange={(v) => onChange({ ...day, end: v })} />
            </div>
            {errors?.hours && <p className="mt-1.5 text-sm text-danger">{errors.hours}</p>}
          </div>

          {day.breaks.map((b, i) => (
            <div key={i}>
              <p className="mb-1.5 text-sm text-muted-foreground">{t.breakLabel}</p>
              <div className="flex items-center gap-2">
                <div className="grid flex-1 grid-cols-2 gap-3">
                  <TimeInput label={`${t.breakLabel} ${t.from.toLowerCase()} · ${name}`} value={b.start} invalid={!!errors?.breaks?.[i]} onChange={(v) => setBreak(i, { start: v })} />
                  <TimeInput label={`${t.breakLabel} ${t.to.toLowerCase()} · ${name}`} value={b.end} invalid={!!errors?.breaks?.[i]} onChange={(v) => setBreak(i, { end: v })} />
                </div>
                <button
                  type="button"
                  aria-label={`${t.removeBreak} · ${name}`}
                  onClick={() => onChange({ ...day, breaks: day.breaks.filter((_, j) => j !== i) })}
                  className="flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-muted"
                >
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </div>
              {errors?.breaks?.[i] && <p className="mt-1.5 text-sm text-danger">{errors.breaks[i]}</p>}
            </div>
          ))}

          {day.breaks.length < 5 && (
            <Button
              size="md"
              variant="ghost"
              aria-label={`${t.addBreak} · ${name}`}
              onClick={() => onChange({ ...day, breaks: [...day.breaks, { start: "13:00", end: "14:00" }] })}
            >
              <Plus className="size-4" aria-hidden />
              {t.addBreak}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

function WeekEditor({ schedule }: { schedule: AdminSchedule }) {
  const ta = useTa();
  const t = ta.schedule;
  const [days, setDays] = useState<DayDraft[]>(() => schedule.days.map(toDraft));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);

  const hasErrors = days.some((d) => validateDay(d, t.errors));

  const save = async () => {
    setSaved(false);
    setError(null);
    if (hasErrors) return setShowErrors(true);
    setBusy(true);
    try {
      const res = await saveSchedule(days.map(toDay));
      setDays(res.days.map(toDraft));
      setSaved(true);
    } catch (err) {
      setError(`${ta.common.saveFailed}: ${(err as ApiError).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3">
      <p className="text-sm text-muted-foreground">{t.tz(schedule.timezone)}</p>
      <ul className="space-y-2">
        {days.map((d, i) => (
          <DayEditor
            key={d.day_of_week}
            day={d}
            onChange={(next) => {
              setSaved(false);
              setDays((all) => all.map((x, j) => (j === i ? next : x)));
            }}
          />
        ))}
      </ul>
      {error && <Alert>{error}</Alert>}
      {showErrors && hasErrors && <Alert>{t.errors.empty}</Alert>}
      {saved && <Alert tone="info">{ta.common.saved}</Alert>}
      <Button className="w-full" disabled={busy} onClick={() => void save()}>
        {busy ? ta.common.saving : t.save}
      </Button>
    </section>
  );
}

const formatDate = (iso: string) => formatDateShort(iso);

function Exceptions({ initial, today }: { initial: ScheduleException[]; today: string }) {
  const ta = useTa();
  const t = ta.schedule;
  const x = t.exceptions;
  const [items, setItems] = useState(initial);
  const [date, setDate] = useState("");
  const [kind, setKind] = useState<"off" | "shift">("off");
  const [reason, setReason] = useState("");
  const [start, setStart] = useState(DEFAULT_START);
  const [end, setEnd] = useState(DEFAULT_END);
  const [dateError, setDateError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => setItems(initial), [initial]);

  const add = async () => {
    setError(null);
    if (!date) return setDateError(x.dateRequired);
    if (kind === "shift" && (!start || !end || end <= start)) return setError(t.errors.order);
    setDateError(null);
    setBusy(true);
    try {
      const created = await createException({
        date,
        reason: reason.trim() || null,
        is_day_off: kind === "off",
        ...(kind === "shift" ? { start_time: start, end_time: end } : {}),
      });
      setItems((list) => [...list, created].sort((a, b) => a.date.localeCompare(b.date)));
      setDate("");
      setReason("");
    } catch (err) {
      const apiErr = err as ApiError;
      setError(`${ta.common.saveFailed}: ${apiErr.fieldErrors?.date ?? apiErr.message}`);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setError(null);
    try {
      await deleteException(id);
      setItems((list) => list.filter((e) => e.id !== id));
    } catch (err) {
      setError(`${ta.common.saveFailed}: ${(err as ApiError).message}`);
    }
  };

  return (
    <section className="mt-8" aria-labelledby="exc-title">
      <h2 id="exc-title" className="mb-3 text-lg font-semibold">
        {x.title}
      </h2>

      {items.length === 0 ? (
        <p className="mb-4 text-sm text-muted-foreground">{x.empty}</p>
      ) : (
        <ul className="mb-4 space-y-2">
          {items.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface p-3.5">
              <div className="min-w-0">
                <p className="font-medium">{formatDate(e.date)}</p>
                <p className="text-sm text-muted-foreground">
                  {e.is_day_off ? x.dayOff : `${x.shift}: ${e.start_time}–${e.end_time}`}
                  {e.reason ? ` · ${e.reason}` : ""}
                </p>
              </div>
              <button
                type="button"
                aria-label={`${x.remove}: ${e.date}`}
                onClick={() => void remove(e.id)}
                className="flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-muted"
              >
                <Trash2 className="size-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}

      <form
        noValidate
        className="space-y-3 rounded-lg border border-border bg-surface p-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        {error && <Alert>{error}</Alert>}
        <div className="grid grid-cols-2 gap-3">
          <Field label={x.date} error={dateError ?? undefined}>
            {({ id, describedBy, invalid }) => (
              <Input id={id} type="date" min={today} aria-describedby={describedBy} invalid={invalid} value={date} onChange={(e) => setDate(e.target.value)} />
            )}
          </Field>
          <Field label={x.kind}>
            {({ id }) => (
              <select id={id} className={inputClass()} value={kind} onChange={(e) => setKind(e.target.value as "off" | "shift")}>
                <option value="off">{x.dayOff}</option>
                <option value="shift">{x.shift}</option>
              </select>
            )}
          </Field>
        </div>
        {kind === "shift" && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={t.from}>{({ id }) => <Input id={id} type="time" step={300} value={start} onChange={(e) => setStart(e.target.value)} />}</Field>
            <Field label={t.to}>{({ id }) => <Input id={id} type="time" step={300} value={end} onChange={(e) => setEnd(e.target.value)} />}</Field>
          </div>
        )}
        <Field label={x.reason} aside={ta.common.optional}>
          {({ id }) => <Input id={id} maxLength={200} placeholder={x.reasonPlaceholder} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
        <Button type="submit" variant="outline" className="w-full" loading={busy}>
          {busy ? x.adding : x.add}
        </Button>
      </form>
    </section>
  );
}

export default function SchedulePage() {
  const ta = useTa();
  const t = ta.schedule;
  const org = useAdminOrg();
  const { state, reload } = useResource(getSchedule);
  const today = useMemo(() => todayInTz(org.timezone), [org.timezone]);

  return (
    <>
      <PageHeader title={t.title} />
      <ResourceGate state={state} onRetry={reload}>
        {(schedule) => (
          <>
            <WeekEditor schedule={schedule} />
            <Exceptions initial={schedule.exceptions} today={today} />
          </>
        )}
      </ResourceGate>
    </>
  );
}
