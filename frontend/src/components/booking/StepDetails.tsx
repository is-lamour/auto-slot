import { MessageSquarePlus, Pencil } from "lucide-react";
import { useState } from "react";
import { Field, Input, inputClass } from "@/components/ui/Field";
import { formatDateShort } from "@/lib/dates";
import { formatDuration, formatPrice } from "@/lib/format";
import { formatLocalPhone, sanitizeLocalPhone } from "@/lib/phone";
import { normalizePlate } from "@/lib/plate";
import { t } from "@/lib/strings";
import type { ISODate, ServicePublic } from "@/types";
import { formatPlate, PlateInput } from "./KzPlate";

export interface FormValues {
  name: string;
  phone: string; // 10 цифр без кода страны
  car: string;
  plate: string; // нормализованный
  comment: string;
}

export type FormErrors = Partial<Record<"name" | "phone" | "car", string>>;

interface Props {
  id: string;
  values: FormValues;
  errors: FormErrors;
  service: ServicePublic;
  date: ISODate;
  time: string;
  autoConfirm: boolean;
  onChange: (patch: Partial<FormValues>) => void;
  onEditTime: () => void;
  onSubmit: () => void;
}

export function StepDetails({ id, values, errors, service, date, time, autoConfirm, onChange, onEditTime, onSubmit }: Props) {
  const [commentOpen, setCommentOpen] = useState(values.comment.length > 0);

  return (
    <form
      id={id}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      className="space-y-5"
    >
      {/* Что выбрано — с возможностью быстро поменять время */}
      <div className="flex items-start justify-between gap-3 rounded-lg border border-border bg-surface px-4 py-3">
        <div className="min-w-0">
          <p className="font-medium leading-snug">{service.name}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {formatDateShort(date)}, {time}
          </p>
          <p className="text-sm text-muted-foreground">
            {formatDuration(service.duration_minutes)}, {formatPrice(service.price)}
          </p>
        </div>
        <button
          type="button"
          onClick={onEditTime}
          className="flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium transition-colors hover:bg-muted"
        >
          <Pencil className="size-3.5" aria-hidden />
          Изменить
        </button>
      </div>

      <Field label={t.fields.name.label} error={errors.name}>
        {({ id: fid, describedBy, invalid }) => (
          <Input
            id={fid}
            name="name"
            autoComplete="name"
            enterKeyHint="next"
            placeholder={t.fields.name.placeholder}
            aria-describedby={describedBy}
            invalid={invalid}
            value={values.name}
            onChange={(e) => onChange({ name: e.target.value })}
          />
        )}
      </Field>

      <Field label={t.fields.phone.label} error={errors.phone}>
        {({ id: fid, describedBy, invalid }) => (
          <div className="relative">
            <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-base font-medium">
              +7
            </span>
            <Input
              id={fid}
              name="tel-national"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              enterKeyHint="next"
              placeholder={t.fields.phone.placeholder}
              aria-describedby={describedBy}
              invalid={invalid}
              className="pl-11"
              value={formatLocalPhone(values.phone)}
              onChange={(e) => onChange({ phone: sanitizeLocalPhone(e.target.value, values.phone) })}
            />
          </div>
        )}
      </Field>

      <Field label={t.fields.car.label} hint={t.fields.car.hint} error={errors.car}>
        {({ id: fid, describedBy, invalid }) => (
          <Input
            id={fid}
            name="car"
            autoComplete="off"
            enterKeyHint="next"
            placeholder={t.fields.car.placeholder}
            aria-describedby={describedBy}
            invalid={invalid}
            value={values.car}
            onChange={(e) => onChange({ car: e.target.value })}
          />
        )}
      </Field>

      <Field label={t.fields.plate.label} aside={t.fields.plate.optional}>
        {({ id: fid }) => (
          <PlateInput
            id={fid}
            name="plate"
            value={formatPlate(values.plate)}
            onChange={(e) => onChange({ plate: normalizePlate(e.target.value) })}
          />
        )}
      </Field>

      {commentOpen ? (
        <Field label={t.fields.comment.label} aside={t.fields.plate.optional}>
          {({ id: fid }) => (
            <textarea
              id={fid}
              name="comment"
              rows={3}
              maxLength={500}
              placeholder={t.fields.comment.placeholder}
              className={`${inputClass()} h-auto resize-none py-3`}
              value={values.comment}
              onChange={(e) => onChange({ comment: e.target.value })}
            />
          )}
        </Field>
      ) : (
        <button
          type="button"
          onClick={() => setCommentOpen(true)}
          className="flex items-center gap-2 rounded-md py-1 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <MessageSquarePlus className="size-4" aria-hidden />
          {t.fields.comment.add}
        </button>
      )}

      <p className="text-sm text-muted-foreground">
        {autoConfirm ? "Запись подтвердится сразу после отправки." : "Мастер подтвердит запись после отправки."} {t.consent}
      </p>
    </form>
  );
}
