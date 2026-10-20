import { Eye, EyeOff, KeyRound } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError } from "@/api/client";
import { checkSession, login } from "@/api/superadmin";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { API_DISABLED, describeError, useClosedPage } from "@/components/superadmin/shared";

/** Ключ из backend (DEV_SUPERADMIN_KEY): действует только при APP_ENV=dev, ALLOW_DEV_SUPERADMIN=true и ADMIN_BASE_URL на localhost. */
export const DEV_SUPERADMIN_KEY = "dev-superadmin-secret-key-123456";

const isDisabled = (err: unknown) => err instanceof ApiError && err.status === 404 && err.message === "Not Found";

/** Вход суперадмина: ключ уходит на сервер один раз и меняется на httpOnly-cookie с сессией.
    Форма обычная «логин + пароль», чтобы менеджер паролей сохранил ключ и подставлял его сам. */
export default function SuperadminLoginPage() {
  const navigate = useNavigate();
  const [key, setKey] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [disabled, setDisabled] = useState(false);

  useClosedPage("Вход — Суперадмин AutoSlot");

  // Уже вошли (cookie жива) — сразу в панель; заодно узнаём, включена ли суперадминка на сервере
  useEffect(() => {
    let alive = true;
    checkSession()
      .then(() => alive && navigate("/superadmin", { replace: true }))
      .catch((err) => alive && isDisabled(err) && setDisabled(true));
    return () => {
      alive = false;
    };
  }, [navigate]);

  async function signIn(value: string) {
    if (busy || !value.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await login(value.trim());
      navigate("/superadmin", { replace: true });
    } catch (err) {
      if (isDisabled(err)) setDisabled(true);
      else setError(err instanceof ApiError && err.status === 401 ? "Неверный ключ" : describeError(err));
      setBusy(false);
    }
  }

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    void signIn(key);
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 px-4 py-10">
      <span className="flex size-12 items-center justify-center rounded-lg bg-brand text-brand-foreground">
        <KeyRound className="size-6" aria-hidden />
      </span>
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">Суперадмин AutoSlot</h1>
        <p className="text-muted-foreground">Вход для владельца платформы.</p>
      </div>

      {disabled && <Alert>{API_DISABLED}</Alert>}
      {error && <Alert>{error}</Alert>}

      <form onSubmit={submit} className="space-y-4">
        {/* Постоянный «логин»: с ним менеджеры паролей уверенно предлагают сохранить и подставить ключ */}
        <input
          type="text"
          name="username"
          autoComplete="username"
          value="superadmin"
          readOnly
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
        />
        <Field
          label="Ключ суперадмина"
          hint="Сохраните его в менеджере паролей — в следующий раз он подставится сам. Вход действует 7 дней."
        >
          {({ id, describedBy }) => (
            <div className="relative">
              <Input
                id={id}
                name="password"
                type={shown ? "text" : "password"}
                autoComplete="current-password"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
                aria-describedby={describedBy}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                className="pr-12"
              />
              <button
                type="button"
                aria-label={shown ? "Скрыть ключ" : "Показать ключ"}
                aria-pressed={shown}
                onClick={() => setShown((v) => !v)}
                className="absolute right-1 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {shown ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}
              </button>
            </div>
          )}
        </Field>
        <Button type="submit" className="w-full" disabled={busy || !key.trim()}>
          {busy ? "Входим…" : "Войти"}
        </Button>
      </form>

      <p className="text-sm text-muted-foreground">
        Ключ — это значение <code>SUPERADMIN_API_KEY</code> в файле <code>.env</code> на сервере. Потеряли — смените его
        на сервере командой <code>bash scripts/rotate-superadmin-key.sh</code>: прежние входы сразу перестанут
        действовать.
      </p>

      {import.meta.env.DEV && (
        <Alert
          tone="info"
          action={
            <Button variant="outline" size="md" disabled={busy} onClick={() => void signIn(DEV_SUPERADMIN_KEY)}>
              Войти с dev-ключом
            </Button>
          }
        >
          Локальная разработка: если в <code>.env</code> стоит <code>ALLOW_DEV_SUPERADMIN=true</code> и не задан{" "}
          <code>SUPERADMIN_API_KEY</code>, бэкенд принимает ключ <code className="break-all">{DEV_SUPERADMIN_KEY}</code>.
        </Alert>
      )}
    </main>
  );
}
