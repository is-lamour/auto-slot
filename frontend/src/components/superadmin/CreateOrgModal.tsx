import { useState, type FormEvent } from "react";
import { ApiError } from "@/api/client";
import { createOrganization } from "@/api/superadmin";
import { Modal } from "@/components/admin/Modal";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { DEFAULT_COUNTRY, isCompletePhoneFor, phoneErrorFor, toE164For, type CountryId } from "@/lib/phone";
import { isValidSlug, slugify, SLUG_MAX, SLUG_MIN } from "@/lib/slugify";
import type { SuperadminOrgCreated } from "@/types";
import { describeError } from "./shared";

type FormErrors = Partial<Record<"name" | "slug" | "phone" | "address" | "city", string>>;

interface Props {
  apiKey: string;
  onClose: () => void;
  onCreated: (org: SuperadminOrgCreated, phone: string) => void;
}

export function CreateOrgModal({ apiKey, onClose, onCreated }: Props) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [country, setCountry] = useState<CountryId>(DEFAULT_COUNTRY);
  const [digits, setDigits] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("");
  const [errors, setErrors] = useState<FormErrors>({});
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const onName = (value: string) => {
    setName(value);
    if (!slugEdited) setSlug(slugify(value));
  };

  function validate(): FormErrors {
    const e: FormErrors = {};
    if (name.trim().length < 2) e.name = "Название — минимум 2 символа";
    if (!isValidSlug(slug)) e.slug = `Только латиница a-z, цифры и дефис между ними, ${SLUG_MIN}–${SLUG_MAX} символов`;
    if (!isCompletePhoneFor(country, digits)) e.phone = phoneErrorFor(country);
    if (address.trim().length < 3) e.address = "Укажите адрес";
    if (city.trim().length < 2) e.city = "Укажите город";
    return e;
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setFormError(null);
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length) return;

    const phone = toE164For(country, digits);
    setBusy(true);
    try {
      const org = await createOrganization(apiKey, {
        name: name.trim(),
        slug,
        phone,
        address: address.trim(),
        city: city.trim(),
      });
      onCreated(org, phone);
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        setErrors({ ...err.fieldErrors });
        setFormError(err.message);
      } else if (err instanceof ApiError && err.status === 409) {
        setErrors({ slug: "Такой slug уже занят — выберите другой" });
      } else {
        setFormError(describeError(err));
      }
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Новое СТО"
      onClose={onClose}
      footer={
        <Button type="submit" form="create-org-form" disabled={busy} className="w-full">
          {busy ? "Создаём…" : "Создать СТО"}
        </Button>
      }
    >
      <form id="create-org-form" onSubmit={submit} noValidate className="space-y-4">
        <Field label="Название СТО" error={errors.name}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              value={name}
              onChange={(e) => onName(e.target.value)}
              invalid={invalid}
              aria-describedby={describedBy}
              placeholder="Нур Авто"
              autoComplete="off"
              autoFocus
            />
          )}
        </Field>
        <Field
          label="Slug (url-имя)"
          error={errors.slug}
          hint={slug ? `Страница записи: /b/${slug}. Потом изменить нельзя.` : "Подставится из названия, можно изменить"}
        >
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              value={slug}
              onChange={(e) => {
                setSlugEdited(true);
                setSlug(e.target.value.trim().toLowerCase());
              }}
              invalid={invalid}
              aria-describedby={describedBy}
              placeholder="nur-avto"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
            />
          )}
        </Field>
        <Field label="Телефон" error={errors.phone}>
          {({ id, describedBy, invalid }) => (
            <PhoneInput
              id={id}
              country={country}
              digits={digits}
              onChange={(v) => {
                setCountry(v.country);
                setDigits(v.digits);
              }}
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
              placeholder="Алматы, ул. Абая, 1"
              autoComplete="off"
            />
          )}
        </Field>
        <Field label="Город" error={errors.city}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              value={city}
              onChange={(e) => setCity(e.target.value)}
              invalid={invalid}
              aria-describedby={describedBy}
              placeholder="Алматы"
              autoComplete="off"
            />
          )}
        </Field>
        {formError && <Alert>{formError}</Alert>}
      </form>
    </Modal>
  );
}
