import { useState, type FormEvent } from "react";
import { ApiError } from "@/api/client";
import { createCompany, updateCompany } from "@/api/superadmin";
import { Modal } from "@/components/admin/Modal";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { isReservedSlug, isValidSlug, slugify, SLUG_MAX, SLUG_MIN } from "@/lib/slugify";
import type { SuperadminCompany, SuperadminCompanyPatch } from "@/types";
import { DangerZone } from "./DangerZone";
import { describeError } from "./shared";

type FormErrors = Partial<Record<"name" | "slug", string>>;

interface Props {
  /** Не задана — создаём новую сеть */
  company?: SuperadminCompany;
  onClose: () => void;
  onSaved: (company: SuperadminCompany) => void;
  /** Открыть окно удаления сети (только при правке) */
  onRequestDelete?: () => void;
}

/** Создание и правка сети. slug необязателен: с ним работает витрина /b/<slug> со списком филиалов. */
export function CompanyFormModal({ company, onClose, onSaved, onRequestDelete }: Props) {
  const [name, setName] = useState(company?.name ?? "");
  const [slug, setSlug] = useState(company?.slug ?? "");
  const [errors, setErrors] = useState<FormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function validate(): FormErrors {
    const e: FormErrors = {};
    if (name.trim().length < 2) e.name = "Название — минимум 2 символа";
    if (slug) {
      if (!isValidSlug(slug)) e.slug = `Только латиница a-z, цифры и дефис между ними, ${SLUG_MIN}–${SLUG_MAX} символов`;
      else if (isReservedSlug(slug)) e.slug = `Адрес «${slug}» зарезервирован для служебных страниц. Выберите другой`;
    }
    return e;
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setFormError(null);
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length) return;

    setBusy(true);
    try {
      let saved: SuperadminCompany;
      if (company) {
        const patch: SuperadminCompanyPatch = {};
        if (name.trim() !== company.name) patch.name = name.trim();
        if (slug !== (company.slug ?? "")) patch.slug = slug || null;
        if (Object.keys(patch).length === 0) return onClose();
        saved = await updateCompany(company.id, patch);
      } else {
        saved = await createCompany({ name: name.trim(), ...(slug ? { slug } : {}) });
      }
      onSaved(saved);
    } catch (err) {
      if (err instanceof ApiError && (err.code === "slug_already_exists" || err.code === "conflict")) {
        setErrors({ slug: "Такой адрес уже занят СТО или другой сетью — выберите другой" });
      } else if (err instanceof ApiError && err.code === "reserved_slug") {
        setErrors({ slug: err.message });
      } else if (err instanceof ApiError && err.status === 422) {
        setErrors({ name: err.fieldErrors.name, slug: err.fieldErrors.slug });
        setFormError(err.message);
      } else {
        setFormError(describeError(err));
      }
      setBusy(false);
    }
  }

  return (
    <Modal
      title={company ? `Редактировать сеть: ${company.name}` : "Новая сеть"}
      onClose={onClose}
      footer={
        <Button type="submit" form="company-form" loading={busy} className="w-full">
          {busy ? "Сохраняем…" : company ? "Сохранить" : "Создать сеть"}
        </Button>
      }
    >
      <form id="company-form" onSubmit={submit} noValidate className="space-y-4">
        <Field label="Название сети" error={errors.name}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              value={name}
              onChange={(e) => setName(e.target.value)}
              invalid={invalid}
              aria-describedby={describedBy}
              placeholder="Denso Service"
              autoComplete="off"
              autoFocus
            />
          )}
        </Field>
        <div className="space-y-2">
          <Field
            label="Адрес витрины сети (slug)"
            aside="Необязательно"
            error={errors.slug}
            hint={
              slug
                ? `Витрина с выбором филиала: /b/${slug}. Адреса филиалов остаются прямыми ссылками.`
                : "Без адреса витрины нет: у филиалов только свои прямые ссылки."
            }
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                value={slug}
                onChange={(e) => setSlug(e.target.value.trim().toLowerCase())}
                invalid={invalid}
                aria-describedby={describedBy}
                placeholder="denso"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
              />
            )}
          </Field>
          <Button type="button" variant="outline" size="md" onClick={() => setSlug(slugify(name))}>
            Сгенерировать из названия
          </Button>
        </div>
        {company && slug !== (company.slug ?? "") && (
          <p role="note" className="text-sm font-medium text-danger">
            Внимание: смена адреса витрины сделает старые ссылки на неё недействительными
          </p>
        )}
        {formError && <Alert>{formError}</Alert>}
      </form>
      {company && onRequestDelete && (
        <DangerZone
          title="Удалить сеть"
          description="Сеть удаляется вместе с аккаунтом владельца и приглашениями. Филиалы при этом не удаляются: сначала их нужно отвязать или удалить."
          buttonLabel="Удалить сеть…"
          onClick={onRequestDelete}
          disabledReason={
            company.branches_count > 0
              ? `Сначала отвяжите или удалите филиалы этой сети (сейчас: ${company.branches_count}).`
              : undefined
          }
        />
      )}
    </Modal>
  );
}
