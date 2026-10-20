import { useState, type FormEvent } from "react";
import { exportBookings } from "@/api/admin";
import { ApiError } from "@/api/client";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { localizeApiError } from "@/lib/apiErrors";
import { cn } from "@/lib/cn";
import { todayInTz } from "@/lib/dates";
import { saveBlob } from "@/lib/download";
import { EXPORT_MAX_DAYS, EXPORT_PRESETS, presetRange, rangeError, type ExportPreset } from "@/lib/exportPeriod";
import { useLanguage } from "@/lib/useLanguage";
import { useTa } from "@/lib/useTa";
import type { BookingStatus, ISODate } from "@/types";
import { Modal } from "./Modal";

/** Порядок статусов в списке — путь записи: ждёт, подтверждена, завершена, отменена, отклонена. */
export const EXPORT_STATUSES: readonly BookingStatus[] = ["pending", "confirmed", "completed", "cancelled", "rejected"];

interface Props {
  /** Часовой пояс СТО: «сегодня» и «этот месяц» считаются по нему, а не по часам телефона */
  timezone: string;
  onClose: () => void;
}

/** Выгрузка записей активного филиала в Excel: период (пресет или свои даты, до 93 дней) и статусы.
    Язык заголовков в файле — язык интерфейса. */
export function ExportBookingsModal({ timezone, onClose }: Props) {
  const ta = useTa();
  const t = ta.history.export;
  const { language } = useLanguage();
  const toast = useToast();
  const [today] = useState(() => todayInTz(timezone));
  const [preset, setPreset] = useState<ExportPreset>("thisMonth");
  const [range, setRange] = useState(() => presetRange("thisMonth", today));
  const [statuses, setStatuses] = useState<readonly BookingStatus[]>(EXPORT_STATUSES);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problem = rangeError(range.from, range.to);
  const rangeMessage = problem === "tooLong" ? t.errors.tooLong(EXPORT_MAX_DAYS) : problem ? t.errors[problem] : undefined;
  const allSelected = statuses.length === EXPORT_STATUSES.length;
  const canSubmit = !problem && statuses.length > 0;

  function choosePreset(p: ExportPreset) {
    setPreset(p);
    if (p !== "custom") setRange(presetRange(p, today));
    setError(null);
  }

  function setDate(edge: "from" | "to", value: ISODate) {
    setPreset("custom");
    setRange((r) => ({ ...r, [edge]: value }));
    setError(null);
  }

  // Порядок выбранных статусов всегда как в списке: так запрос не зависит от порядка кликов
  const toggle = (s: BookingStatus) =>
    setStatuses((cur) => EXPORT_STATUSES.filter((x) => (x === s ? !cur.includes(x) : cur.includes(x))));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      // Все статусы — без фильтра: тот же результат, короче адрес
      const { blob, filename } = await exportBookings(range.from, range.to, {
        statuses: allSelected ? [] : [...statuses],
        lang: language,
      });
      saveBlob(blob, filename ?? `autoslot-${range.from}_${range.to}.xlsx`);
      toast.success(t.ready);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return; // сессия сброшена — layout уведёт на вход
      setError(err instanceof ApiError ? localizeApiError(err, language) : t.failed);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={t.title}
      onClose={onClose}
      footer={
        <Button type="submit" form="export-form" className="w-full" loading={busy} disabled={!canSubmit}>
          {t.submit}
        </Button>
      }
    >
      <form id="export-form" onSubmit={submit} noValidate className="space-y-5">
        <p className="text-sm text-muted-foreground">{t.hint(EXPORT_MAX_DAYS)}</p>

        <div className="space-y-3">
          <div role="group" aria-label={t.period} className="flex flex-wrap gap-2">
            {EXPORT_PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={preset === p}
                onClick={() => choosePreset(p)}
                className={cn(
                  "h-10 rounded-full border px-4 text-sm font-medium transition-colors",
                  preset === p ? "border-brand bg-brand text-brand-foreground" : "border-border bg-surface hover:bg-muted",
                )}
              >
                {t.presets[p]}
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t.from}>
              {({ id }) => (
                <Input id={id} type="date" value={range.from} onChange={(e) => setDate("from", e.target.value)} />
              )}
            </Field>
            <Field label={t.to} error={rangeMessage}>
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  type="date"
                  value={range.to}
                  invalid={invalid}
                  aria-describedby={describedBy}
                  onChange={(e) => setDate("to", e.target.value)}
                />
              )}
            </Field>
          </div>
        </div>

        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-sm font-medium">{t.statuses}</legend>
          <label className="flex min-h-10 items-center gap-3 text-[15px] font-medium">
            <input
              type="checkbox"
              className="size-5 accent-brand"
              checked={allSelected}
              onChange={() => setStatuses(allSelected ? [] : EXPORT_STATUSES)}
            />
            {t.allStatuses}
          </label>
          <div className="space-y-1 border-l border-border pl-4">
            {EXPORT_STATUSES.map((s) => (
              <label key={s} className="flex min-h-10 items-center gap-3 text-[15px]">
                <input type="checkbox" className="size-5 accent-brand" checked={statuses.includes(s)} onChange={() => toggle(s)} />
                {ta.status[s]}
              </label>
            ))}
          </div>
          {statuses.length === 0 && <p className="text-sm text-danger">{t.errors.noStatus}</p>}
        </fieldset>

        {error && <Alert>{error}</Alert>}
      </form>
    </Modal>
  );
}
