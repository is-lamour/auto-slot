import { MapPin } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { getOrganization, updateOrganization } from "@/api/admin";
import type { ApiError } from "@/api/client";
import { ImageField } from "@/components/admin/ImageField";
import { PageHeader, ResourceGate } from "@/components/admin/ResourceGate";
import { OrgBanner, OrgLogo } from "@/components/booking/OrgBranding";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input, inputClass } from "@/components/ui/Field";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { useTa } from "@/lib/useTa";
import { cn } from "@/lib/cn";
import { useColorScheme } from "@/lib/useColorScheme";
import { isImageSrc } from "@/lib/image";
import { CURRENCIES, currencyName, formatMoney, type CurrencyCode } from "@/lib/currency";
import { DEFAULT_COUNTRY, isCompletePhoneFor, phoneErrorFor, splitE164, toE164For } from "@/lib/phone";
import { splitServerErrors, summarizeErrors, type SettingsField } from "@/lib/settingsErrors";
import { parseHex, themeStyle } from "@/lib/theme";
import { TIMEZONE_GROUPS, TIMEZONES, timezoneLabel } from "@/lib/timezones";
import { useResource } from "@/lib/useResource";
import type { AdminOrganizationFull, AdminTheme, OrganizationPatch } from "@/types";

const RADII: NonNullable<AdminTheme["radius"]>[] = ["sharp", "soft", "round"];

type Errors = Partial<Record<SettingsField, string>>;

const normalizeBrand = (v: string) => (v.startsWith("#") || v === "" ? v : `#${v}`);

function Preview({ name, address, brand, radius, logo, banner, currency }: { name: string; address: string; brand: string; radius: AdminTheme["radius"]; logo: string; banner: string; currency: CurrencyCode }) {
  const ta = useTa();
  const t = ta.settings;
  const { resolved: colorScheme } = useColorScheme();
  const style = themeStyle({ brand: parseHex(brand) ? brand : undefined, radius: radius ?? undefined }, colorScheme);
  return (
    <div
      aria-label={t.preview}
      style={style}
      className="overflow-hidden rounded-lg border border-border bg-background text-foreground"
    >
      <div className="space-y-3 p-4">
        <OrgBanner src={isImageSrc(banner) ? banner : null} className="h-20" />
        <div className="flex items-start gap-3">
          <OrgLogo src={isImageSrc(logo) ? logo : null} name={name} />
          <div className="min-w-0">
            <p data-testid="preview-name" className="text-lg font-semibold leading-tight">{name || "—"}</p>
            <p className="mt-1 flex items-start gap-1.5 text-sm text-muted-foreground">
              <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{address || "—"}</span>
            </p>
          </div>
        </div>
        <div className="rounded-lg border-2 border-brand bg-surface p-3">
          <p className="font-medium">{t.previewService}</p>
          <p className="text-sm text-muted-foreground">{t.previewDuration} · {formatMoney(12000, currency)}</p>
        </div>
        <div data-testid="preview-button" className="flex h-11 items-center justify-center rounded-lg bg-brand font-semibold text-brand-foreground">
          {t.previewButton}
        </div>
      </div>
    </div>
  );
}

function SettingsForm({ org, onSaved }: { org: AdminOrganizationFull; onSaved: (o: AdminOrganizationFull) => void }) {
  const ta = useTa();
  const t = ta.settings;
  const [name, setName] = useState(org.name);
  const [phone, setPhone] = useState(() => splitE164(org.phone));
  const [address, setAddress] = useState(org.address);
  const [city, setCity] = useState(org.city);
  const [extraPhone, setExtraPhone] = useState(() => (org.extra_phone ? splitE164(org.extra_phone) : { country: DEFAULT_COUNTRY, digits: "" }));
  const [whatsapp, setWhatsapp] = useState(org.whatsapp ? `+${org.whatsapp}` : "");
  const [instagram, setInstagram] = useState(org.instagram ?? "");
  const [website, setWebsite] = useState(org.website ?? "");
  const [brand, setBrand] = useState(org.theme.brand ?? "");
  const [radius, setRadius] = useState<AdminTheme["radius"]>(org.theme.radius);
  const [logo, setLogo] = useState(org.theme.logo_url ?? "");
  const [banner, setBanner] = useState(org.theme.banner_url ?? "");
  const [timezone, setTimezone] = useState(org.timezone);
  const [currency, setCurrency] = useState<CurrencyCode>(org.currency);
  const [autoConfirm, setAutoConfirm] = useState(org.auto_confirm);
  const [timeoutMinutes, setTimeoutMinutes] = useState(String(org.pending_timeout_minutes));
  const [timeoutAction, setTimeoutAction] = useState(org.pending_timeout_action);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [tzChanged, setTzChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [noChanges, setNoChanges] = useState(false);

  const touch = <T,>(set: (v: T) => void) => (v: T) => {
    setSaved(false);
    setNoChanges(false);
    set(v);
  };
  const colorValue = useMemo(() => (parseHex(brand) ? normalizeBrand(brand).toLowerCase() : "#ffc400"), [brand]);

  const formRef = useRef<HTMLFormElement>(null);
  const [focusTick, setFocusTick] = useState(0);

  // После ошибки уводим пользователя к первому проблемному полю (форма длинная, оно может быть за экраном)
  useEffect(() => {
    if (!focusTick) return;
    const el = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (el) {
      el.focus();
      el.scrollIntoView?.({ block: "center" });
    } else formRef.current?.querySelector('[data-testid="save-error"]')?.scrollIntoView?.({ block: "center" });
  }, [focusTick]);

  const fail = (fields: Errors, detached: ReturnType<typeof splitServerErrors>["detached"] = []) => {
    setErrors(fields);
    setFormError(summarizeErrors(fields, detached));
    setFocusTick((n) => n + 1);
  };

  /** Что изменилось относительно сохранённых настроек: на сервер уходит только это, проверяется тоже только это.
      Так нетронутое (в том числе старое значение из БД) не может помешать сохранить другое поле. */
  const collectChanges = (): { patch: OrganizationPatch; errors: Errors } => {
    const patch: OrganizationPatch = {};
    const e: Errors = {};

    if (name.trim() !== org.name) {
      if (name.trim().length < 2) e.name = t.errors.name;
      patch.name = name.trim();
    }
    const phoneE164 = toE164For(phone.country, phone.digits);
    if (phoneE164 !== org.phone) {
      if (!isCompletePhoneFor(phone.country, phone.digits)) e.phone = phoneErrorFor(phone.country);
      patch.phone = phoneE164;
    }
    if (address.trim() !== org.address) {
      if (address.trim().length < 2) e.address = t.errors.address;
      patch.address = address.trim();
    }
    if (city.trim() !== org.city) {
      if (city.trim().length < 2) e.city = t.errors.city;
      patch.city = city.trim();
    }
    if (timezone !== org.timezone) patch.timezone = timezone;
    if (currency !== org.currency) patch.currency = currency;

    // Контакты: пустое поле = очистить; формат окончательно проверяет и нормализует сервер
    const extra = extraPhone.digits ? toE164For(extraPhone.country, extraPhone.digits) : null;
    if (extra !== (org.extra_phone ?? null)) {
      if (extraPhone.digits && !isCompletePhoneFor(extraPhone.country, extraPhone.digits)) e.extraPhone = phoneErrorFor(extraPhone.country);
      patch.extra_phone = extra;
    }
    const waDigits = whatsapp.replace(/\D/g, "");
    if (waDigits !== (org.whatsapp ?? "")) {
      if (whatsapp.trim() && (waDigits.length < 8 || waDigits.length > 15)) e.whatsapp = t.errors.whatsapp;
      patch.whatsapp = whatsapp.trim() || null;
    }
    if (instagram.trim() !== (org.instagram ?? "")) patch.instagram = instagram.trim() || null;
    if (website.trim() !== (org.website ?? "")) patch.website = website.trim() || null;

    if (autoConfirm !== org.auto_confirm) patch.auto_confirm = autoConfirm;
    // Таймаут важен только при ручном подтверждении
    if (!autoConfirm) {
      const minutes = Number(timeoutMinutes);
      if (minutes !== org.pending_timeout_minutes || timeoutMinutes.trim() === "") {
        if (!(Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440) || timeoutMinutes.trim() === "") e.timeout = t.pendingMinutesInvalid;
        patch.pending_timeout_minutes = minutes;
      }
      if (timeoutAction !== org.pending_timeout_action) patch.pending_timeout_action = timeoutAction;
    }

    const theme: Partial<AdminTheme> = {};
    const brandValue = brand ? normalizeBrand(brand).toLowerCase() : null;
    if (brandValue !== (org.theme.brand ?? null)) {
      if (brand && !parseHex(brand)) e.brand = t.brandInvalid;
      theme.brand = brandValue;
    }
    if (radius !== org.theme.radius) theme.radius = radius;
    if ((logo || null) !== (org.theme.logo_url ?? null)) theme.logo_url = logo || null;
    if ((banner || null) !== (org.theme.banner_url ?? null)) theme.banner_url = banner || null;
    if (Object.keys(theme).length) patch.theme = theme;

    return { patch, errors: e };
  };

  const submit = async () => {
    const { patch, errors: found } = collectChanges();
    setFormError(null);
    setSaved(false);
    setErrors({});
    if (Object.keys(found).length) return fail(found);
    if (Object.keys(patch).length === 0) {
      setFormError(null);
      setNoChanges(true);
      return;
    }
    setNoChanges(false);

    setBusy(true);
    try {
      const updated = await updateOrganization(patch);
      setSaved(true);
      setTzChanged(updated.timezone !== org.timezone);
      onSaved(updated);
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr.status === 409) {
        // есть активные будущие записи: сервер объясняет, почему нельзя сменить пояс
        fail({ timezone: apiErr.message });
      } else if (Object.keys(apiErr.fieldErrors ?? {}).length) {
        const { fields, detached } = splitServerErrors(apiErr.fieldErrors);
        fail(fields, detached);
      } else setFormError(`${ta.common.saveFailed}: ${apiErr.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
      <form
        ref={formRef}
        noValidate
        className="min-w-0 space-y-6"
        onSubmit={(ev) => {
          ev.preventDefault();
          void submit();
        }}
      >
        <section className="space-y-4" aria-labelledby="profile-title">
          <h2 id="profile-title" className="text-lg font-semibold">{t.profile}</h2>
          <Field label={t.name} error={errors.name}>
            {({ id, describedBy, invalid }) => (
              <Input id={id} aria-describedby={describedBy} invalid={invalid} value={name} onChange={(e) => touch(setName)(e.target.value)} />
            )}
          </Field>
          <Field label={t.phone} error={errors.phone}>
            {({ id, describedBy, invalid }) => (
              <PhoneInput
                id={id}
                country={phone.country}
                digits={phone.digits}
                onChange={touch(setPhone)}
                invalid={invalid}
                describedBy={describedBy}
              />
            )}
          </Field>
          <Field label={t.address} error={errors.address}>
            {({ id, describedBy, invalid }) => (
              <Input id={id} aria-describedby={describedBy} invalid={invalid} value={address} onChange={(e) => touch(setAddress)(e.target.value)} />
            )}
          </Field>
          <Field label={t.city} error={errors.city}>
            {({ id, describedBy, invalid }) => (
              <Input id={id} aria-describedby={describedBy} invalid={invalid} value={city} onChange={(e) => touch(setCity)(e.target.value)} />
            )}
          </Field>
          <Field label={t.timezone} hint={t.timezoneHint} error={errors.timezone}>
            {({ id, describedBy, invalid }) => (
              <select
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid || undefined}
                className={inputClass(invalid)}
                value={timezone}
                onChange={(e) => touch(setTimezone)(e.target.value)}
              >
                {!TIMEZONES.some((z) => z.value === org.timezone) && <option value={org.timezone}>{org.timezone}</option>}
                {TIMEZONE_GROUPS.map((g) => (
                  <optgroup key={g.label} label={g.label}>
                    {g.zones.map((z) => (
                      <option key={z.value} value={z.value}>
                        {timezoneLabel(z)}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            )}
          </Field>
          <Field label={t.currency} hint={t.currencyHint} error={errors.currency}>
            {({ id, describedBy, invalid }) => (
              <select
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid || undefined}
                className={inputClass(invalid)}
                value={currency}
                onChange={(e) => touch(setCurrency)(e.target.value as CurrencyCode)}
              >
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.symbol} {currencyName(c.code)} ({c.code})
                  </option>
                ))}
              </select>
            )}
          </Field>
        </section>

        <section className="space-y-4" aria-labelledby="contacts-title">
          <div>
            <h2 id="contacts-title" className="text-lg font-semibold">{t.contacts}</h2>
            <p className="text-sm text-muted-foreground">{t.contactsHint}</p>
          </div>
          <Field label={t.extraPhone} error={errors.extraPhone}>
            {({ id, describedBy, invalid }) => (
              <PhoneInput
                id={id}
                country={extraPhone.country}
                digits={extraPhone.digits}
                onChange={touch(setExtraPhone)}
                invalid={invalid}
                describedBy={describedBy}
              />
            )}
          </Field>
          <Field label={t.whatsapp} hint={t.whatsappHint} error={errors.whatsapp}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                type="tel"
                autoComplete="off"
                placeholder="+7 701 123 45 67"
                aria-describedby={describedBy}
                invalid={invalid}
                value={whatsapp}
                onChange={(e) => touch(setWhatsapp)(e.target.value)}
              />
            )}
          </Field>
          <Field label={t.instagram} hint={t.instagramHint} error={errors.instagram}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                autoComplete="off"
                autoCapitalize="none"
                placeholder="nomad.auto"
                aria-describedby={describedBy}
                invalid={invalid}
                value={instagram}
                onChange={(e) => touch(setInstagram)(e.target.value)}
              />
            )}
          </Field>
          <Field label={t.website} hint={t.websiteHint} error={errors.website}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                type="url"
                autoComplete="off"
                autoCapitalize="none"
                placeholder="nomad-auto.kz"
                aria-describedby={describedBy}
                invalid={invalid}
                value={website}
                onChange={(e) => touch(setWebsite)(e.target.value)}
              />
            )}
          </Field>
        </section>

        <section className="space-y-4" aria-labelledby="booking-title">
          <h2 id="booking-title" className="text-lg font-semibold">{t.booking}</h2>
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-surface p-3">
            <input
              type="checkbox"
              role="switch"
              checked={autoConfirm}
              onChange={(e) => touch(setAutoConfirm)(e.target.checked)}
              className="mt-1 size-5 shrink-0 accent-[hsl(var(--brand))]"
            />
            <span>
              <span className="block font-medium">{t.autoConfirm}</span>
              <span className="block text-sm text-muted-foreground">{autoConfirm ? t.autoConfirmOn : t.autoConfirmOff}</span>
            </span>
          </label>
          {!autoConfirm && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t.pendingMinutes} hint={t.pendingMinutesHint} error={errors.timeout}>
                {({ id, describedBy, invalid }) => (
                  <Input
                    id={id}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={1440}
                    aria-describedby={describedBy}
                    invalid={invalid}
                    value={timeoutMinutes}
                    onChange={(e) => touch(setTimeoutMinutes)(e.target.value)}
                  />
                )}
              </Field>
              <Field label={t.pendingAction}>
                {({ id }) => (
                  <select
                    id={id}
                    className={inputClass()}
                    value={timeoutAction}
                    onChange={(e) => touch(setTimeoutAction)(e.target.value as "confirm" | "reject")}
                  >
                    <option value="reject">{t.pendingActions.reject}</option>
                    <option value="confirm">{t.pendingActions.confirm}</option>
                  </select>
                )}
              </Field>
            </div>
          )}
        </section>

        <section className="space-y-4" aria-labelledby="look-title">
          <h2 id="look-title" className="text-lg font-semibold">{t.look}</h2>
          <Field label={t.brand} hint={t.brandHint} error={errors.brand}>
            {({ id, describedBy, invalid }) => (
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label={t.brandPalette(t.brand)}
                  value={colorValue}
                  onChange={(e) => touch(setBrand)(e.target.value)}
                  className="size-12 shrink-0 cursor-pointer rounded-lg border border-border bg-surface p-1"
                />
                <Input
                  id={id}
                  autoComplete="off"
                  placeholder="#FFC400"
                  aria-describedby={describedBy}
                  invalid={invalid}
                  maxLength={7}
                  value={brand}
                  onChange={(e) => touch(setBrand)(e.target.value.trim())}
                />
                {brand && (
                  <Button size="lg" variant="ghost" onClick={() => touch(setBrand)("")}>
                    {t.brandReset}
                  </Button>
                )}
              </div>
            )}
          </Field>

          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">{t.radius}</legend>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t.radius}>
              {RADII.map((r) => (
                <button
                  key={r}
                  type="button"
                  role="radio"
                  aria-checked={radius === r}
                  onClick={() => touch(setRadius)(r)}
                  className={cn(
                    "h-12 border text-sm font-medium transition-colors",
                    r === "sharp" ? "rounded" : r === "soft" ? "rounded-xl" : "rounded-3xl",
                    radius === r ? "border-foreground bg-muted" : "border-border bg-surface hover:bg-muted",
                  )}
                >
                  {t.radii[r]}
                </button>
              ))}
            </div>
          </fieldset>

          <ImageField kind="logo" label={t.logo} hint={t.logoHint} value={logo} error={errors.logo} onChange={touch(setLogo)} />
          <ImageField kind="banner" label={t.banner} hint={t.bannerHint} value={banner} error={errors.banner} onChange={touch(setBanner)} />
        </section>

        {formError && (
          <div data-testid="save-error">
            <Alert>{formError}</Alert>
          </div>
        )}
        {noChanges && <Alert tone="info">{t.noChanges}</Alert>}
        {saved && <Alert tone="info">{ta.common.saved}</Alert>}
        {saved && tzChanged && <Alert tone="info">{t.timezoneChanged}</Alert>}
        <Button type="submit" className="w-full" loading={busy}>
          {busy ? ta.common.saving : ta.common.save}
        </Button>
      </form>

      <aside className="min-w-0 lg:sticky lg:top-32 lg:self-start">
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">{t.preview}</h2>
        <Preview name={name} address={address} brand={brand} radius={radius} logo={logo} banner={banner} currency={currency} />
        <p className="mt-2 break-all text-xs text-muted-foreground">
          {t.link}: {window.location.origin}/b/{org.slug}
        </p>
      </aside>
    </div>
  );
}

export default function SettingsPage() {
  const ta = useTa();
  const t = ta.settings;
  const { state, reload, setData } = useResource(getOrganization);
  return (
    <>
      <PageHeader title={t.title} />
      <ResourceGate state={state} onRetry={reload}>
        {(org) => <SettingsForm org={org} onSaved={(o) => setData(() => o)} />}
      </ResourceGate>
    </>
  );
}
