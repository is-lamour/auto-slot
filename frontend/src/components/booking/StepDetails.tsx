import { MessageSquarePlus, Pencil } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ConsentCheckbox, ConsentLink } from "@/components/ui/ConsentCheckbox";
import { Field, Input, inputClass } from "@/components/ui/Field";
import { LEGAL_PATHS } from "@/legal/paths";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { formatDateShort } from "@/lib/dates";
import { formatDuration, formatPrice } from "@/lib/format";
import type { CountryId } from "@/lib/phone";
import type { ISODate, ServicePublic } from "@/types";
import { PlateField } from "./KzPlate";

export interface FormValues {
  name: string;
  phoneCountry: CountryId;
  phone: string; // цифры без кода страны (у «Другой страны» — полный номер с кодом)
  car: string;
  plate: string; // нормализованный
  plateForeign: boolean; // иностранный / нестандартный номер: свободный ввод вместо маски РК
  comment: string;
}

export type FormErrors = Partial<Record<"name" | "phone" | "car" | "consent", string>>;

interface Props {
  id: string;
  values: FormValues;
  errors: FormErrors;
  /** Галочка согласия: не хранится вместе с данными водителя — отмечается заново при каждой записи */
  consent: boolean;
  onConsent: (checked: boolean) => void;
  service: ServicePublic;
  currency?: string;
  date: ISODate;
  time: string;
  autoConfirm: boolean;
  /** Значение скрытого поля-ловушки (у человека всегда пустое) */
  trap: string;
  onTrap: (value: string) => void;
  onChange: (patch: Partial<FormValues>) => void;
  onEditTime: () => void;
  onSubmit: () => void;
}

export function StepDetails({ id, values, errors, consent, onConsent, service, currency, date, time, autoConfirm, trap, onTrap, onChange, onEditTime, onSubmit }: Props) {
  const { t } = useTranslation("client");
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
      <div className="flex items-start justify-between gap-3 rounded-lg border border-border bg-surface p-4 shadow-card">
        <div className="min-w-0">
          <p className="font-semibold leading-snug tracking-tight">{service.name}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {formatDateShort(date)}, {time}
          </p>
          <p className="text-sm text-muted-foreground">
            {formatDuration(service.duration_minutes)}, {formatPrice(service.price, currency)}
          </p>
        </div>
        <button
          type="button"
          onClick={onEditTime}
          className="flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium transition-colors hover:bg-muted"
        >
          <Pencil className="size-3.5" aria-hidden />
          {t("details.edit")}
        </button>
      </div>

      <Field label={t("fields.name.label")} error={errors.name}>
        {({ id: fid, describedBy, invalid }) => (
          <Input
            id={fid}
            name="name"
            autoComplete="name"
            enterKeyHint="next"
            placeholder={t("fields.name.placeholder")}
            aria-describedby={describedBy}
            invalid={invalid}
            value={values.name}
            onChange={(e) => onChange({ name: e.target.value })}
          />
        )}
      </Field>

      <Field label={t("fields.phone.label")} error={errors.phone}>
        {({ id: fid, describedBy, invalid }) => (
          <PhoneInput
            id={fid}
            name="tel-national"
            autoComplete="tel-national"
            enterKeyHint="next"
            describedBy={describedBy}
            invalid={invalid}
            country={values.phoneCountry}
            digits={values.phone}
            onChange={({ country, digits }) => onChange({ phoneCountry: country, phone: digits })}
          />
        )}
      </Field>

      <Field label={t("fields.car.label")} hint={t("fields.car.hint")} error={errors.car}>
        {({ id: fid, describedBy, invalid }) => (
          <Input
            id={fid}
            name="car"
            autoComplete="off"
            enterKeyHint="next"
            placeholder={t("fields.car.placeholder")}
            aria-describedby={describedBy}
            invalid={invalid}
            value={values.car}
            onChange={(e) => onChange({ car: e.target.value })}
          />
        )}
      </Field>

      <Field label={t("fields.plate.label")} aside={t("fields.plate.optional")}>
        {({ id: fid }) => (
          <PlateField
            id={fid}
            value={values.plate}
            foreign={values.plateForeign}
            onChange={({ plate, foreign }) => onChange({ plate, plateForeign: foreign })}
          />
        )}
      </Field>

      {commentOpen ? (
        <Field label={t("fields.comment.label")} aside={t("fields.plate.optional")}>
          {({ id: fid }) => (
            <textarea
              id={fid}
              name="comment"
              rows={3}
              maxLength={500}
              placeholder={t("fields.comment.placeholder")}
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
          {t("fields.comment.add")}
        </button>
      )}

      {/* Поле-ловушка от ботов: человек его не видит и не достанет с клавиатуры; заполненное — backend отклонит запись.
          Не display:none — простые боты такие поля пропускают */}
      <div aria-hidden="true" className="pointer-events-none absolute -left-[9999px] h-px w-px overflow-hidden opacity-0">
        <label>
          {t("details.trap")}
          <input
            type="text"
            name="user_note"
            tabIndex={-1}
            autoComplete="off"
            value={trap}
            onChange={(e) => onTrap(e.target.value)}
          />
        </label>
      </div>

      <ConsentCheckbox name="consent" checked={consent} onChange={onConsent} error={errors.consent}>
        {t("consentCheck.before")}
        <ConsentLink href={LEGAL_PATHS.consent}>{t("consentCheck.link")}</ConsentLink>
        {t("consentCheck.middle")}
        <ConsentLink href={LEGAL_PATHS.privacy}>{t("consentCheck.policy")}</ConsentLink>
        {t("consentCheck.after")}
      </ConsentCheckbox>

      <p className="text-sm text-muted-foreground">{autoConfirm ? t("details.autoConfirm") : t("details.manualConfirm")}</p>
    </form>
  );
}
