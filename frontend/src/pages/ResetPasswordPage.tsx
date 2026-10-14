import { KeyRound } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { previewPasswordReset, resetPassword } from "@/api/admin";
import { ApiError } from "@/api/client";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { LanguageSwitcher } from "@/components/ui/LanguageSwitcher";
import { useTa } from "@/lib/useTa";
import { describeError } from "@/lib/errors";

type State = { status: "loading" } | { status: "ready"; name: string } | { status: "invalid" };
type FormErrors = Partial<Record<"password" | "repeat", string>>;

const PASSWORD_MIN = 8;

/** Новый пароль по одноразовой ссылке от владельца СТО, администратора или бота.
    Предпросмотр ссылку не расходует, поэтому повторный запрос (StrictMode, обновление страницы) безопасен.
    После сохранения все прежние сессии сотрудника закрыты — отправляем на обычный вход. */
export default function ResetPasswordPage() {
  const ta = useTa();
  const t = ta.reset;
  const token = useSearchParams()[0].get("token");
  const navigate = useNavigate();
  const [state, setState] = useState<State>({ status: "loading" });
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [errors, setErrors] = useState<FormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    setState({ status: "loading" });
    previewPasswordReset(token)
      .then((res) => alive && setState({ status: "ready", name: res.full_name }))
      .catch(() => alive && setState({ status: "invalid" }));
    return () => {
      alive = false;
    };
  }, [token]);

  if (!token || state.status === "invalid") {
    return (
      <Shell>
        <h1 className="text-xl font-semibold">{t.failedTitle}</h1>
        <p className="text-muted-foreground">{token ? t.failedText : t.noToken}</p>
        <Link to="/admin/login" className="text-sm font-medium underline">
          {t.toLogin}
        </Link>
      </Shell>
    );
  }

  if (state.status === "loading") {
    return (
      <Shell>
        <p role="status" className="text-muted-foreground">
          {t.checking}
        </p>
      </Shell>
    );
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setFormError(null);
    const found: FormErrors = {};
    if (password.length < PASSWORD_MIN) found.password = t.errors.password;
    else if (repeat !== password) found.repeat = t.errors.repeat;
    setErrors(found);
    if (Object.keys(found).length) return;

    setBusy(true);
    try {
      await resetPassword(token!, password);
      navigate("/admin/login", { replace: true, state: { passwordChanged: true } });
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setState({ status: "invalid" }); // ссылку тем временем использовали или она истекла
      } else if (err instanceof ApiError && err.status === 422 && err.fieldErrors.password) {
        setErrors({ password: err.fieldErrors.password });
      } else {
        setFormError(err instanceof ApiError ? describeError(err) : ta.common.saveFailed);
      }
      setBusy(false);
    }
  }

  return (
    <Shell>
      <span className="flex size-12 items-center justify-center rounded-lg bg-brand text-brand-foreground">
        <KeyRound className="size-6" aria-hidden />
      </span>
      <h1 className="text-2xl font-semibold">{t.title}</h1>
      <p className="text-muted-foreground">{t.intro(state.name)}</p>

      <form onSubmit={submit} noValidate className="space-y-4">
        <Field label={t.password} error={errors.password} hint={t.passwordHint}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              name="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              invalid={invalid}
              aria-describedby={describedBy}
            />
          )}
        </Field>
        <Field label={t.repeat} error={errors.repeat}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              name="password-repeat"
              type="password"
              autoComplete="new-password"
              value={repeat}
              onChange={(e) => setRepeat(e.target.value)}
              invalid={invalid}
              aria-describedby={describedBy}
            />
          )}
        </Field>

        {formError && <Alert>{formError}</Alert>}
        <Button type="submit" loading={busy} className="w-full">
          {busy ? t.submitting : t.submit}
        </Button>
      </form>
      <Link to="/admin/login" className="text-sm font-medium underline">
        {t.toLogin}
      </Link>
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 px-4 py-10">
      <div className="flex justify-end">
        <LanguageSwitcher variant="compact" />
      </div>
      {children}
    </main>
  );
}
