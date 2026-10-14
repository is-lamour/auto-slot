import { Send } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { forgotPassword, loginWithPassword } from "@/api/admin";
import { ApiError } from "@/api/client";
import { getPublicConfig } from "@/api/public";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ColorSchemeSwitcher } from "@/components/ui/ColorSchemeSwitcher";
import { LanguageSwitcher } from "@/components/ui/LanguageSwitcher";
import { Field, Input } from "@/components/ui/Field";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { setToken } from "@/lib/adminSession";
import { useTa } from "@/lib/useTa";
import { describeError } from "@/lib/errors";
import { DEFAULT_COUNTRY, isCompletePhoneFor, toE164For, type CountryId } from "@/lib/phone";

/** Вход мастера: телефон + пароль (после приглашения от владельца) либо ссылка из Telegram-бота.
    Бот остаётся рабочей альтернативой: кнопка открывает его сразу с командой входа (t.me/<бот>?start=login). */
export default function LoginPage() {
  const ta = useTa();
  const state = useLocation().state as { expired?: boolean; passwordChanged?: boolean } | null;
  const expired = state?.expired;
  const navigate = useNavigate();
  const [bot, setBot] = useState<string | null>(null);
  const [country, setCountry] = useState<CountryId>(DEFAULT_COUNTRY);
  const [digits, setDigits] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ phone?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState<{ open: boolean; busy: boolean; message?: string; error?: string }>({
    open: false,
    busy: false,
  });

  /** «Забыли пароль?»: сервер отвечает одинаково на любой номер — показываем его текст как есть. */
  async function requestReset() {
    if (!isCompletePhoneFor(country, digits)) {
      setErrors((e) => ({ ...e, phone: ta.login.errors.phone }));
      return;
    }
    setErrors((e) => ({ ...e, phone: undefined }));
    setForgot({ open: true, busy: true });
    try {
      const res = await forgotPassword(toE164For(country, digits));
      setForgot({ open: true, busy: false, message: res.message || ta.login.forgotFallback });
    } catch (err) {
      const error =
        err instanceof ApiError && err.status === 429
          ? ta.login.errors.tooMany(err.retryAfter ?? 60)
          : err instanceof ApiError
            ? describeError(err)
            : ta.common.saveFailed;
      setForgot({ open: true, busy: false, error });
    }
  }

  useEffect(() => {
    let alive = true;
    getPublicConfig()
      .then((cfg) => alive && setBot(cfg.telegram_bot_username))
      .catch(() => {}); // без имени бота остаётся текстовая инструкция
    return () => {
      alive = false;
    };
  }, []);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setFormError(null);
    const found: typeof errors = {};
    if (!isCompletePhoneFor(country, digits)) found.phone = ta.login.errors.phone;
    if (!password) found.password = ta.login.errors.password;
    setErrors(found);
    if (Object.keys(found).length) return;

    setBusy(true);
    try {
      const res = await loginWithPassword(toE164For(country, digits), password);
      setToken(res.access_token);
      navigate("/admin", { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setFormError(ta.login.errors.wrong);
      else if (err instanceof ApiError && err.status === 429) setFormError(ta.login.errors.tooMany(err.retryAfter ?? 60));
      else setFormError(err instanceof ApiError ? err.message : ta.common.saveFailed);
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 px-4 py-10">
      <div className="flex items-center justify-between gap-3">
        <span className="flex size-12 items-center justify-center rounded-lg bg-brand text-brand-foreground">
          <Send className="size-6" aria-hidden />
        </span>
        <div className="flex items-center gap-2">
          <LanguageSwitcher variant="compact" className="size-10" />
          <ColorSchemeSwitcher className="border border-border bg-surface" />
        </div>
      </div>
      <h1 className="text-2xl font-semibold">{ta.login.title}</h1>
      {expired && <Alert tone="info">{ta.login.expired}</Alert>}
      {state?.passwordChanged && <Alert tone="info">{ta.login.passwordChanged}</Alert>}

      <form onSubmit={submit} noValidate aria-label={ta.login.formTitle} className="space-y-4">
        <Field label={ta.login.phone} error={errors.phone}>
          {({ id, describedBy, invalid }) => (
            <PhoneInput
              id={id}
              name="username"
              country={country}
              digits={digits}
              onChange={(v) => {
                setCountry(v.country);
                setDigits(v.digits);
              }}
              invalid={invalid}
              describedBy={describedBy}
              autoComplete="username"
              enterKeyHint="next"
            />
          )}
        </Field>
        <Field label={ta.login.password} error={errors.password}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              invalid={invalid}
              aria-describedby={describedBy}
            />
          )}
        </Field>
        {formError && <Alert>{formError}</Alert>}
        <Button type="submit" loading={busy} className="w-full">
          {busy ? ta.login.submitting : ta.login.submit}
        </Button>
        <button
          type="button"
          className="text-sm font-medium underline"
          aria-expanded={forgot.open}
          onClick={() => setForgot((f) => ({ ...f, open: !f.open }))}
        >
          {ta.login.forgot}
        </button>
      </form>

      {forgot.open && (
        <section aria-label={ta.login.forgotTitle} className="space-y-3 rounded-lg border border-border bg-surface p-4">
          <h2 className="font-semibold">{ta.login.forgotTitle}</h2>
          {forgot.message ? (
            <Alert tone="info">{forgot.message}</Alert>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">{ta.login.forgotText}</p>
              {forgot.error && <Alert>{forgot.error}</Alert>}
              <Button variant="outline" className="w-full" loading={forgot.busy} onClick={() => void requestReset()}>
                {forgot.busy ? ta.login.forgotSending : ta.login.forgotSubmit}
              </Button>
            </>
          )}
          <p className="text-sm text-muted-foreground">{ta.login.forgotOwnerHint}</p>
        </section>
      )}

      <div className="flex items-center gap-3 text-sm text-muted-foreground" aria-hidden>
        <span className="h-px flex-1 bg-border" />
        {ta.login.or}
        <span className="h-px flex-1 bg-border" />
      </div>

      {bot ? (
        <>
          <p className="text-muted-foreground">{ta.login.textWithButton}</p>
          <a
            href={`https://t.me/${encodeURIComponent(bot)}?start=login`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-brand px-5 text-base font-semibold text-brand-foreground transition-[filter] hover:brightness-95 active:brightness-90"
          >
            <Send className="size-4" aria-hidden />
            {ta.login.openBot}
          </a>
        </>
      ) : (
        <p className="text-muted-foreground">{ta.login.text}</p>
      )}
      <p className="text-sm text-muted-foreground">{ta.login.hint}</p>
    </main>
  );
}
