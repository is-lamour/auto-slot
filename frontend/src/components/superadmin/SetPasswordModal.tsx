import { Dices } from "lucide-react";
import { useState } from "react";
import { setUserPassword } from "@/api/superadmin";
import { Modal } from "@/components/admin/Modal";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { generatePassword } from "@/lib/generatePassword";
import { CopyButton, describeError } from "./shared";

/** Совпадает с серверной проверкой: не короче 8 символов и не длиннее 72 байт (предел bcrypt). */
const PASSWORD_MIN = 8;
const PASSWORD_MAX_BYTES = 72;

function validate(password: string): string | null {
  if (password.length < PASSWORD_MIN) return `Пароль не короче ${PASSWORD_MIN} символов`;
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) {
    return `Пароль слишком длинный (не более ${PASSWORD_MAX_BYTES} байт)`;
  }
  return null;
}

/** Ручная установка пароля. После успеха пароль остаётся на экране, чтобы его скопировать и отправить в мессенджер;
    на сервере он нигде не хранится в открытом виде, а в браузере живёт только пока открыто окно. */
export function SetPasswordModal({
  user,
  onClose,
}: {
  user: { id: string; full_name: string };
  onClose: () => void;
}) {
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const problem = password ? validate(password) : null;

  async function save() {
    const invalid = validate(password);
    if (invalid) {
      setError(invalid);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await setUserPassword(user.id, password);
      setDone(password);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSaving(false);
    }
  }

  if (done !== null) {
    return (
      <Modal
        title={`Пароль задан: ${user.full_name}`}
        onClose={onClose}
        footer={
          <Button className="w-full" onClick={onClose}>
            Готово
          </Button>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Новый пароль действует сразу, все прежние входы пользователя закрыты. Отправьте пароль лично — после
            закрытия окна показать его снова будет нельзя.
          </p>
          <code className="block break-all rounded-lg bg-muted px-3 py-2 text-base font-semibold">{done}</code>
          <CopyButton text={done} label="Копировать пароль" copiedMessage="Пароль скопирован" />
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title={`Задать пароль: ${user.full_name}`}
      onClose={onClose}
      footer={
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={onClose} disabled={saving}>
            Отмена
          </Button>
          <Button className="flex-1" onClick={() => void save()} disabled={saving || password.length === 0}>
            {saving ? "Сохраняем…" : "Задать пароль"}
          </Button>
        </div>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="Новый пароль" hint={`Не короче ${PASSWORD_MIN} символов`} error={problem ?? undefined}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setError(null);
              }}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              maxLength={200}
            />
          )}
        </Field>
        <Button type="button" variant="outline" onClick={() => setPassword(generatePassword())}>
          <Dices className="size-4" aria-hidden />
          Сгенерировать случайный пароль
        </Button>
        <Alert tone="info">Все текущие сессии пользователя будут закрыты, а висящая ссылка сброса пароля — отозвана.</Alert>
        {error && <Alert>{error}</Alert>}
      </form>
    </Modal>
  );
}
