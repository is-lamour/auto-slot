import { useState, type FormEvent, type ReactNode } from "react";
import { Modal } from "@/components/admin/Modal";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { describeError } from "@/lib/errors";

const normalize = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

interface Props {
  title: string;
  /** Название, которое нужно ввести, чтобы разблокировать кнопку */
  entityName: string;
  confirmLabel: string;
  /** Что именно будет удалено */
  children: ReactNode;
  /** Выполняет удаление; ошибка показывается в окне, успех закрывает его на стороне вызывающего */
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

/** Подтверждение необратимого удаления: кнопка включается, только когда введено название. */
export function ConfirmDeleteModal({ title, entityName, confirmLabel, children, onConfirm, onClose }: Props) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = normalize(typed) === normalize(entityName);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (!matches || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  }

  // Пока идёт удаление, окно не закрывается: иначе результат остался бы неизвестен
  const close = busy ? () => {} : onClose;

  return (
    <Modal
      title={title}
      onClose={close}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" size="md" disabled={busy} onClick={close} className="w-full sm:w-auto">
            Отмена
          </Button>
          <Button
            type="submit"
            form="confirm-delete-form"
            variant="danger"
            size="md"
            loading={busy}
            disabled={!matches}
            className="w-full sm:w-auto"
          >
            {busy ? "Удаляем…" : confirmLabel}
          </Button>
        </div>
      }
    >
      <form id="confirm-delete-form" onSubmit={submit} noValidate className="space-y-4">
        <div className="space-y-3 text-sm">{children}</div>
        <Field label={`Введите название «${entityName}» для подтверждения`}>
          {({ id, describedBy }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={entityName}
              disabled={busy}
            />
          )}
        </Field>
        {error && <Alert>{error}</Alert>}
      </form>
    </Modal>
  );
}
