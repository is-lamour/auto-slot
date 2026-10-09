import { useState, type FormEvent } from "react";
import { ApiError } from "@/api/client";
import { updateOrganization } from "@/api/superadmin";
import { Modal } from "@/components/admin/Modal";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input, inputClass } from "@/components/ui/Field";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { isCompletePhoneFor, phoneErrorFor, splitE164, toE164For } from "@/lib/phone";
import { isReservedSlug, isValidSlug, slugify, SLUG_MAX, SLUG_MIN } from "@/lib/slugify";
import { TIMEZONE_GROUPS } from "@/lib/timezones";
import type { SuperadminCompany, SuperadminOrgListItem, SuperadminOrgPatch, SuperadminOrgUpdated } from "@/types";
import { DangerZone } from "./DangerZone";
import { describeError } from "./shared";

type FormErrors = Partial<Record<"name" | "slug" | "phone" | "address" | "timezone", string>>;

const FIELDS = ["name", "slug", "phone", "address", "timezone"] as const;
const RESERVED_MESSAGE = (slug: string) => `Адрес «${slug}» зарезервирован для служебных страниц. Выберите другой`;

interface Props {
  org: SuperadminOrgListItem;
  /** Сети для выбора; пусто и у СТО нет сети — поле «Сеть» не показывается */
  companies?: SuperadminCompany[];
  onClose: () => void;
  /** slugChanged — адрес страницы записи сменился: старые ссылки больше не работают */
  onSaved: (org: SuperadminOrgUpdated, slugChanged: boolean) => void;
  /** Открыть окно удаления СТО (оно подменяет это окно) */
  onRequestDelete?: () => void;
}

/** Правка СТО суперадмином. Slug здесь меняется только явно: за названием он сам не следует (ссылки в 2ГИС/Instagram). */
export function EditOrgModal({ org, companies = [], onClose, onSaved, onRequestDelete }: Props) {
  const [companyId, setCompanyId] = useState(org.company_id ?? "");
  const [name, setName] = useState(org.name);
  const [slug, setSlug] = useState(org.slug);
  const [phone, setPhone] = useState(() => splitE164(org.phone));
  const [address, setAddress] = useState(org.address);
  const [timezone, setTimezone] = useState(org.timezone);
  const [active, setActive] = useState(org.is_active);
  const [errors, setErrors] = useState<FormErrors>({});
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  function validate(): FormErrors {
    const e: FormErrors = {};
    if (name.trim().length < 2) e.name = "Название — минимум 2 символа";
    if (!isValidSlug(slug)) e.slug = `Только латиница a-z, цифры и дефис между ними, ${SLUG_MIN}–${SLUG_MAX} символов`;
    else if (isReservedSlug(slug)) e.slug = RESERVED_MESSAGE(slug);
    if (!isCompletePhoneFor(phone.country, phone.digits)) e.phone = phoneErrorFor(phone.country);
    if (address.trim().length < 3) e.address = "Укажите адрес";
    return e;
  }

  /** Только изменённые поля: так не затираем то, что мастер успел поправить сам, и не трогаем лишнее. */
  function changes(): SuperadminOrgPatch {
    const patch: SuperadminOrgPatch = {};
    const e164 = toE164For(phone.country, phone.digits);
    if (name.trim() !== org.name) patch.name = name.trim();
    if (slug !== org.slug) patch.slug = slug;
    if (address.trim() !== org.address) patch.address = address.trim();
    if (e164 !== org.phone) patch.phone = e164;
    if (timezone !== org.timezone) patch.timezone = timezone;
    if (active !== org.is_active) patch.is_active = active;
    if (companyId !== (org.company_id ?? "")) patch.company_id = companyId || null;
    return patch;
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setFormError(null);
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length) return;

    const patch = changes();
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }

    setBusy(true);
    try {
      const updated = await updateOrganization(org.id, patch);
      onSaved(updated, patch.slug !== undefined);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.code === "slug_already_exists") {
        setErrors({ slug: "Такой адрес уже занят другим СТО — выберите другой" });
      } else if (err instanceof ApiError && err.status === 422 && err.code === "reserved_slug") {
        setErrors({ slug: err.message });
      } else if (err instanceof ApiError && err.status === 422) {
        const fieldErrors: FormErrors = {};
        for (const f of FIELDS) if (err.fieldErrors[f]) fieldErrors[f] = err.fieldErrors[f];
        setErrors(fieldErrors);
        setFormError(Object.keys(fieldErrors).length ? err.message : describeError(err));
      } else {
        // 409 без кода slug (например, смена пояса при активных записях) и всё остальное — над кнопкой
        setFormError(describeError(err));
      }
      setBusy(false);
    }
  }

  const slugChanged = slug !== org.slug;

  return (
    <Modal
      title={`Редактировать: ${org.name}`}
      onClose={onClose}
      footer={
        <Button type="submit" form="edit-org-form" loading={busy} className="w-full">
          {busy ? "Сохраняем…" : "Сохранить"}
        </Button>
      }
    >
      <form id="edit-org-form" onSubmit={submit} noValidate className="space-y-4">
        <Field label="Название СТО" error={errors.name}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              value={name}
              onChange={(e) => setName(e.target.value)}
              invalid={invalid}
              aria-describedby={describedBy}
              autoComplete="off"
              autoFocus
            />
          )}
        </Field>

        <div className="space-y-2">
          <Field label="Slug (url-имя)" error={errors.slug}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                value={slug}
                onChange={(e) => setSlug(e.target.value.trim().toLowerCase())}
                invalid={invalid}
                aria-describedby={describedBy}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
              />
            )}
          </Field>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">
              Страница записи: <code>/b/{slug || "…"}</code>
            </p>
            <Button type="button" variant="outline" size="md" onClick={() => setSlug(slugify(name))}>
              Сгенерировать из названия
            </Button>
          </div>
          <p
            role="note"
            className={slugChanged ? "text-sm font-medium text-danger" : "text-sm text-muted-foreground"}
          >
            Внимание: смена адреса ссылки сделает старые ссылки в 2ГИС/Instagram недействительными
          </p>
        </div>

        <Field label="Телефон" error={errors.phone}>
          {({ id, describedBy, invalid }) => (
            <PhoneInput
              id={id}
              country={phone.country}
              digits={phone.digits}
              onChange={(v) => setPhone({ country: v.country, digits: v.digits })}
              invalid={invalid}
              describedBy={describedBy}
            />
          )}
        </Field>

        <Field label="Адрес" error={errors.address}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              invalid={invalid}
              aria-describedby={describedBy}
              autoComplete="off"
            />
          )}
        </Field>

        <Field
          label="Часовой пояс"
          error={errors.timezone}
          hint="Сменить можно, только пока нет активных будущих записей"
        >
          {({ id, describedBy, invalid }) => (
            <select
              id={id}
              className={inputClass(invalid)}
              aria-describedby={describedBy}
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
            >
              {TIMEZONE_GROUPS.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.zones.map((z) => (
                    <option key={z.value} value={z.value}>
                      {z.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          )}
        </Field>

        <div>
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="mt-1 size-5 shrink-0 accent-[hsl(var(--brand))]"
            />
            <span>
              <span className="block text-sm font-medium">СТО активно</span>
              <span className="block text-sm text-muted-foreground">
                Если выключить: страница записи и вход мастера в админку закрываются. Данные и записи сохраняются.
              </span>
            </span>
          </label>
        </div>

        {(companies.length > 0 || org.company_id) && (
          <Field label="Сеть" hint="Привязка к сети не меняет ссылку на запись и сотрудников этого СТО.">
            {({ id, describedBy }) => (
              <select
                id={id}
                aria-describedby={describedBy}
                className={inputClass()}
                value={companyId}
                onChange={(e) => setCompanyId(e.target.value)}
              >
                <option value="">Без сети (одиночное СТО)</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}

        {formError && <Alert>{formError}</Alert>}
      </form>
      {onRequestDelete && (
        <DangerZone
          title="Удалить СТО"
          description="СТО исчезнет навсегда вместе с записями, сотрудниками и графиком. Чтобы только закрыть запись и вход, снимите галочку «СТО активно» и сохраните."
          buttonLabel="Удалить СТО…"
          onClick={onRequestDelete}
        />
      )}
    </Modal>
  );
}
