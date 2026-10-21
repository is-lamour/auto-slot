import { UserPlus } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { acceptInvite, previewInvite } from "@/api/admin";
import { ApiError } from "@/api/client";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ConsentCheckbox, ConsentLink } from "@/components/ui/ConsentCheckbox";
import { Field, Input } from "@/components/ui/Field";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { LEGAL_PATHS } from "@/legal/paths";
import { hasPersistentToken, setToken } from "@/lib/adminSession";
import { LanguageSwitcher } from "@/components/ui/LanguageSwitcher";
import { useTa } from "@/lib/useTa";
import { formatPhoneDisplay } from "@/lib/format";
import { DEFAULT_COUNTRY, isCompletePhoneFor, splitE164, toE164For, type CountryId } from "@/lib/phone";
import type { AccessToken, InvitePreview } from "@/types";

type State = { status: "loading" } | { status: "ready"; invite: InvitePreview } | { status: "invalid" };
type FormErrors = Partial<Record<"name" | "phone" | "password" | "consent", string>>;

const PASSWORD_MIN = 8;

/** Принятие приглашения: человек видит, куда его зовут, задаёт имя, телефон и пароль — и сразу попадает в кабинет.
    Приглашение «вернуть доступ» (reset) просит только новый пароль: имя и номер у сотрудника уже есть.
    Предпросмотр ссылку не расходует, поэтому повторный запрос (StrictMode, обновление страницы) безопасен. */
export default function InviteAcceptPage() {
  const ta = useTa();
  const token = useSearchParams()[0].get("token");
  const navigate = useNavigate();
  const [state, setState] = useState<State>({ status: "loading" });
  const [name, setName] = useState("");
  const [country, setCountry] = useState<CountryId>(DEFAULT_COUNTRY);
  const [digits, setDigits] = useState("");
  const [password, setPassword] = useState("");
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Новый вход готов, но в браузере уже есть другой: ждём выбора, не затирая его молча
  const [created, setCreated] = useState<AccessToken | null>(null);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    setState({ status: "loading" });
    previewInvite(token)
      .then((invite) => {
        if (!alive) return;
        setName(invite.full_name ?? "");
        if (invite.phone) {
          const split = splitE164(invite.phone);
          setCountry(split.country);
          setDigits(split.digits);
        }
        setState({ status: "ready", invite });
      })
      .catch(() => alive && setState({ status: "invalid" }));
    return () => {
      alive = false;
    };
  }, [token]);

  if (!token || state.status === "invalid") {
    return (
      <Shell>
        <h1 className="text-xl font-semibold">{ta.invite.failedTitle}</h1>
        <p className="text-muted-foreground">{token ? ta.invite.failedText : ta.invite.noToken}</p>
        <Link to="/admin/login" className="text-sm font-medium underline">
          {ta.invite.haveAccount}
        </Link>
      </Shell>
    );
  }

  if (created) {
    return (
      <Shell>
        <h1 className="text-xl font-semibold">{ta.support.accountCreated}</h1>
        <p className="text-muted-foreground">{ta.support.accountCreatedText}</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            className="flex-1"
            onClick={() => {
              setToken(created.access_token, "persistent");
              navigate("/admin", { replace: true });
            }}
          >
            {ta.support.useNew}
          </Button>
          <Button variant="outline" className="flex-1" onClick={() => navigate("/admin", { replace: true })}>
            {ta.support.keep}
          </Button>
        </div>
      </Shell>
    );
  }

  if (state.status === "loading") {
    return (
      <Shell>
        <p role="status" className="text-muted-foreground">
          {ta.invite.checking}
        </p>
      </Shell>
    );
  }

  const { invite } = state;
  const reset = invite.reset === true;
  const where = invite.organization_name ?? invite.company_name ?? "AutoSlot";
  const roleName = invite.title ?? ta.roles[invite.role];
  const phoneLocked = invite.phone !== null;

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setFormError(null);
    const found: FormErrors = {};
    if (!reset && name.trim().length < 2) found.name = ta.invite.errors.name;
    if (!reset && !phoneLocked && !isCompletePhoneFor(country, digits)) found.phone = ta.invite.errors.phone;
    if (password.length < PASSWORD_MIN) found.password = ta.invite.errors.password;
    if (!consent) found.consent = ta.invite.errors.consent;
    setErrors(found);
    if (Object.keys(found).length) return;

    setBusy(true);
    try {
      const res = await acceptInvite(
        reset
          ? { token: token!, password }
          : {
              token: token!,
              full_name: name.trim(),
              ...(phoneLocked ? {} : { phone: toE164For(country, digits) }),
              password,
            },
      );
      if (hasPersistentToken()) {
        setCreated(res);
      } else {
        setToken(res.access_token);
        navigate("/admin", { replace: true });
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === "phone_already_registered") {
        setErrors({ phone: ta.invite.errors.phoneTaken });
      } else if (err instanceof ApiError && err.status === 404) {
        setState({ status: "invalid" }); // ссылку тем временем использовали или отозвали
      } else if (err instanceof ApiError && err.status === 422 && Object.keys(err.fieldErrors).length) {
        const f = err.fieldErrors;
        setErrors({ name: f.full_name, phone: f.phone, password: f.password });
        setFormError(err.message);
      } else {
        setFormError(err instanceof ApiError ? err.message : ta.common.saveFailed);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      <span className="flex size-12 items-center justify-center rounded-lg bg-brand text-brand-foreground">
        <UserPlus className="size-6" aria-hidden />
      </span>
      <h1 className="text-2xl font-semibold">{reset ? ta.invite.resetTitle : ta.invite.title}</h1>
      <p className="text-muted-foreground">
        {reset ? ta.invite.resetIntro(invite.full_name ?? "") : ta.invite.intro(where, roleName)}
      </p>

      <form onSubmit={submit} noValidate className="space-y-4">
        {!reset && (
          <>
            <Field label={ta.invite.name} error={errors.name}>
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  name="name"
                  autoComplete="name"
                  placeholder={ta.invite.namePlaceholder}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  invalid={invalid}
                  aria-describedby={describedBy}
                />
              )}
            </Field>

            <Field label={ta.invite.phone} error={errors.phone} hint={phoneLocked ? ta.invite.phoneLocked : undefined}>
              {({ id, describedBy, invalid }) =>
                phoneLocked ? (
                  <Input id={id} name="username" value={formatPhoneDisplay(invite.phone!)} readOnly aria-describedby={describedBy} />
                ) : (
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
                  />
                )
              }
            </Field>
          </>
        )}

        <Field label={reset ? ta.invite.resetPassword : ta.invite.password} error={errors.password} hint={ta.invite.passwordHint}>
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

        <ConsentCheckbox
          name="consent"
          checked={consent}
          onChange={(checked) => {
            setConsent(checked);
            if (checked) setErrors(({ consent: _c, ...rest }) => rest);
          }}
          error={errors.consent}
        >
          {ta.invite.consentBefore}
          <ConsentLink href={LEGAL_PATHS.privacy}>{ta.invite.consentPolicy}</ConsentLink>
          {ta.invite.consentAfter}
        </ConsentCheckbox>

        {formError && <Alert>{formError}</Alert>}
        <Button type="submit" loading={busy} className="w-full">
          {busy ? ta.invite.submitting : reset ? ta.invite.resetSubmit : ta.invite.submit}
        </Button>
      </form>
      <Link to="/admin/login" className="text-sm font-medium underline">
        {ta.invite.haveAccount}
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
