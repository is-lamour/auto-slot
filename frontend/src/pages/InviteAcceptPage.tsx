import { UserPlus } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { acceptInvite, previewInvite } from "@/api/admin";
import { ApiError } from "@/api/client";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { setToken } from "@/lib/adminSession";
import { ta } from "@/lib/adminStrings";
import { formatPhoneDisplay } from "@/lib/format";
import { DEFAULT_COUNTRY, isCompletePhoneFor, splitE164, toE164For, type CountryId } from "@/lib/phone";
import type { InvitePreview } from "@/types";

type State = { status: "loading" } | { status: "ready"; invite: InvitePreview } | { status: "invalid" };
type FormErrors = Partial<Record<"name" | "phone" | "password", string>>;

const PASSWORD_MIN = 8;

/** Принятие приглашения: человек видит, куда его зовут, задаёт имя, телефон и пароль — и сразу попадает в кабинет.
    Предпросмотр ссылку не расходует, поэтому повторный запрос (StrictMode, обновление страницы) безопасен. */
export default function InviteAcceptPage() {
  const token = useSearchParams()[0].get("token");
  const navigate = useNavigate();
  const [state, setState] = useState<State>({ status: "loading" });
  const [name, setName] = useState("");
  const [country, setCountry] = useState<CountryId>(DEFAULT_COUNTRY);
  const [digits, setDigits] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<FormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
  const where = invite.organization_name ?? invite.company_name ?? "AutoSlot";
  const phoneLocked = invite.phone !== null;

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setFormError(null);
    const found: FormErrors = {};
    if (name.trim().length < 2) found.name = ta.invite.errors.name;
    if (!phoneLocked && !isCompletePhoneFor(country, digits)) found.phone = ta.invite.errors.phone;
    if (password.length < PASSWORD_MIN) found.password = ta.invite.errors.password;
    setErrors(found);
    if (Object.keys(found).length) return;

    setBusy(true);
    try {
      const res = await acceptInvite({
        token: token!,
        full_name: name.trim(),
        ...(phoneLocked ? {} : { phone: toE164For(country, digits) }),
        password,
      });
      setToken(res.access_token);
      navigate("/admin", { replace: true });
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
      setBusy(false);
    }
  }

  return (
    <Shell>
      <span className="flex size-12 items-center justify-center rounded-lg bg-brand text-brand-foreground">
        <UserPlus className="size-6" aria-hidden />
      </span>
      <h1 className="text-2xl font-semibold">{ta.invite.title}</h1>
      <p className="text-muted-foreground">{ta.invite.intro(where, ta.roles[invite.role])}</p>

      <form onSubmit={submit} noValidate className="space-y-4">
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

        <Field label={ta.invite.password} error={errors.password} hint={ta.invite.passwordHint}>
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

        {formError && <Alert>{formError}</Alert>}
        <Button type="submit" disabled={busy} className="w-full">
          {busy ? ta.invite.submitting : ta.invite.submit}
        </Button>
      </form>
      <Link to="/admin/login" className="text-sm font-medium underline">
        {ta.invite.haveAccount}
      </Link>
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 px-4 py-10">{children}</main>;
}
