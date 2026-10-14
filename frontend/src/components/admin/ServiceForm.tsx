import { useState } from "react";
import { createService, updateService } from "@/api/admin";
import type { ApiError } from "@/api/client";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input, inputClass } from "@/components/ui/Field";
import { useTa } from "@/lib/useTa";
import { currencySymbol } from "@/lib/currency";
import type { AdminService } from "@/types";
import { Modal } from "./Modal";

const MAX_PRICE = 100_000_000; // как MAX_PRICE на backend
type Errors = Partial<Record<"name" | "duration" | "price", string>>;
const SERVER_FIELD: Record<string, keyof Errors> = { name: "name", duration_minutes: "duration", price: "price" };

export function ServiceForm({
  service,
  currency,
  onClose,
  onSaved,
}: {
  service: AdminService | null;
  currency?: string;
  onClose: () => void;
  onSaved: (s: AdminService) => void;
}) {
  const ta = useTa();
  const t = ta.services;
  const symbol = currencySymbol(currency);
  const [name, setName] = useState(service?.name ?? "");
  const [duration, setDuration] = useState(service ? String(service.duration_minutes) : "30");
  const [price, setPrice] = useState(service ? String(service.price) : "");
  const [description, setDescription] = useState(service?.description ?? "");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const e: Errors = {};
    const d = Number(duration);
    const p = Number(price);
    if (name.trim().length < 2) e.name = t.errors.name;
    if (!Number.isInteger(d) || d < 5 || d > 720) e.duration = t.errors.duration;
    if (price.trim() === "" || !Number.isInteger(p) || p < 0 || p > MAX_PRICE) e.price = t.errors.price(symbol);
    setErrors(e);
    setFormError(null);
    if (Object.keys(e).length) return;

    const payload = { name: name.trim(), duration_minutes: d, price: p, description: description.trim() || null };
    setBusy(true);
    try {
      onSaved(service ? await updateService(service.id, payload) : await createService(payload));
    } catch (err) {
      const apiErr = err as ApiError;
      const mapped: Errors = {};
      for (const [k, v] of Object.entries(apiErr.fieldErrors ?? {})) if (SERVER_FIELD[k]) mapped[SERVER_FIELD[k]] = v;
      if (Object.keys(mapped).length) setErrors(mapped);
      else setFormError(`${ta.common.saveFailed}: ${apiErr.message}`);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={service ? t.editTitle : t.addTitle}
      onClose={onClose}
      footer={
        <Button type="submit" form="service-form" className="w-full" loading={busy}>
          {busy ? ta.common.saving : ta.common.save}
        </Button>
      }
    >
      <form
        id="service-form"
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {formError && <Alert>{formError}</Alert>}
        <Field label={t.name} error={errors.name}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              autoFocus
              autoComplete="off"
              placeholder={t.namePlaceholder}
              aria-describedby={describedBy}
              invalid={invalid}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t.duration} error={errors.duration}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                inputMode="numeric"
                aria-describedby={describedBy}
                invalid={invalid}
                value={duration}
                onChange={(e) => setDuration(e.target.value.replace(/\D/g, "").slice(0, 3))}
              />
            )}
          </Field>
          <Field label={t.price(symbol)} error={errors.price}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                inputMode="numeric"
                aria-describedby={describedBy}
                invalid={invalid}
                value={price}
                onChange={(e) => setPrice(e.target.value.replace(/\D/g, "").slice(0, 9))}
              />
            )}
          </Field>
        </div>
        <Field label={t.description} aside={ta.common.optional}>
          {({ id }) => (
            <textarea
              id={id}
              rows={3}
              maxLength={1000}
              placeholder={t.descriptionPlaceholder}
              className={`${inputClass()} h-auto resize-none py-3`}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          )}
        </Field>
      </form>
    </Modal>
  );
}
