import { useState, type FormEvent } from "react";
import { ApiError } from "@/api/client";
import { createOwnerInvite } from "@/api/superadmin";
import { Modal } from "@/components/admin/Modal";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input, inputClass } from "@/components/ui/Field";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { useToast } from "@/components/ui/Toast";
import { DEFAULT_COUNTRY, isCompletePhoneFor, phoneErrorFor, toE164For, type CountryId } from "@/lib/phone";
import type { InviteCreated } from "@/types";
import { CopyButton, describeError } from "./shared";

export interface InviteTarget {
  /** Приглашение владельца всей сети или (при выбранном филиале) одного СТО */
  companyId?: string;
  companyName?: string;
  /** Филиалы сети для выбора области доступа */
  branches?: { id: string; name: string }[];
  /** Одиночное СТО: приглашение сразу в него */
  organizationId?: string;
  organizationName?: string;
}

const formatUntil = (iso: string) =>
  new Date(iso).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Ссылка-приглашение для владельца. Токен виден только в этот момент: в БД лежит один хэш. */
export function OwnerInviteModal({ target, onClose, onCreated }: { target: InviteTarget; onClose: () => void; onCreated?: () => void }) {
  const [scope, setScope] = useState(""); // "" — вся сеть, иначе id филиала
  const [name, setName] = useState("");
  const [country, setCountry] = useState<CountryId>(DEFAULT_COUNTRY);
  const [digits, setDigits] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<InviteCreated | null>(null);
  const toast = useToast();

  const title = target.organizationName
    ? `Владелец СТО «${target.organizationName}»`
    : `Владелец сети «${target.companyName ?? ""}»`;

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setFormError(null);
    if (digits && !isCompletePhoneFor(country, digits)) return setPhoneError(phoneErrorFor(country));
    setPhoneError(null);
    setBusy(true);
    try {
      const organizationId = target.organizationId ?? (scope || undefined);
      const res = await createOwnerInvite({
        ...(organizationId ? { organization_id: organizationId } : { company_id: target.companyId }),
        ...(digits ? { phone: toE164For(country, digits) } : {}),
        ...(name.trim() ? { full_name: name.trim() } : {}),
      });
      setCreated(res);
      toast.success("Приглашение создано");
      onCreated?.();
    } catch (err) {
      if (err instanceof ApiError && err.code === "phone_already_registered") setPhoneError(err.message);
      else setFormError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    return (
      <Modal
        title="Ссылка для владельца"
        onClose={onClose}
        footer={
          <Button className="w-full" onClick={onClose}>
            Готово
          </Button>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Отправьте её владельцу в мессенджере. Ссылка одноразовая и действует до {formatUntil(created.expires_at)}.
            Повторно показать её нельзя — при необходимости создайте новую.
          </p>
          <code className="block break-all rounded-lg bg-muted px-3 py-2 text-sm">{created.invite_url}</code>
          <CopyButton text={created.invite_url} label="Копировать ссылку" copiedMessage="Ссылка скопирована" />
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <Button type="submit" form="owner-invite-form" loading={busy} className="w-full">
          {busy ? "Создаём…" : "Создать ссылку"}
        </Button>
      }
    >
      <form id="owner-invite-form" onSubmit={submit} noValidate className="space-y-4">
        {target.branches && !target.organizationId && (
          <Field label="Доступ" hint="Владелец всей сети видит все филиалы и может переключаться между ними.">
            {({ id, describedBy }) => (
              <select id={id} aria-describedby={describedBy} className={inputClass()} value={scope} onChange={(e) => setScope(e.target.value)}>
                <option value="">Вся сеть</option>
                {target.branches!.map((b) => (
                  <option key={b.id} value={b.id}>
                    Только «{b.name}»
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        <Field label="Имя владельца" aside="Необязательно">
          {({ id }) => <Input id={id} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field
          label="Телефон владельца"
          aside="Необязательно"
          hint="Если указать, зарегистрироваться по ссылке можно будет только с этим номером."
          error={phoneError ?? undefined}
        >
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
        {formError && <Alert>{formError}</Alert>}
      </form>
    </Modal>
  );
}
