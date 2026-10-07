import { MapPin } from "lucide-react";
import { useMemo, useState } from "react";
import { getOrganization, updateOrganization } from "@/api/admin";
import type { ApiError } from "@/api/client";
import { ImageField } from "@/components/admin/ImageField";
import { PageHeader, ResourceGate } from "@/components/admin/ResourceGate";
import { OrgBanner, OrgLogo } from "@/components/booking/OrgBranding";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input, inputClass } from "@/components/ui/Field";
import { ta } from "@/lib/adminStrings";
import { cn } from "@/lib/cn";
import { isImageSrc } from "@/lib/image";
import { formatLocalPhone, isCompletePhone, sanitizeLocalPhone, toE164 } from "@/lib/phone";
import { parseHex, themeStyle } from "@/lib/theme";
import { TIMEZONES } from "@/lib/timezones";
import { useResource } from "@/lib/useResource";
import type { AdminOrganizationFull, AdminTheme } from "@/types";

const t = ta.settings;
const RADII: NonNullable<AdminTheme["radius"]>[] = ["sharp", "soft", "round"];

type Errors = Partial<
  Record<
    | "name" | "phone" | "address" | "city" | "brand" | "logo" | "banner" | "timezone" | "timeout"
    | "extraPhone" | "whatsapp" | "instagram" | "website",
    string
  >
>;
const SERVER_FIELD: Record<string, keyof Errors> = {
  extra_phone: "extraPhone",
  whatsapp: "whatsapp",
  instagram: "instagram",
  website: "website",
  name: "name",
  phone: "phone",
  address: "address",
  city: "city",
  brand: "brand",
  logo_url: "logo",
  banner_url: "banner",
  timezone: "timezone",
  pending_timeout_minutes: "timeout",
};

const normalizeBrand = (v: string) => (v.startsWith("#") || v === "" ? v : `#${v}`);

function Preview({ name, address, brand, radius, logo, banner }: { name: string; address: string; brand: string; radius: AdminTheme["radius"]; logo: string; banner: string }) {
  const style = themeStyle({ brand: parseHex(brand) ? brand : undefined, radius: radius ?? undefined });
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
          <p className="text-sm text-muted-foreground">{t.previewMeta}</p>
        </div>
        <div data-testid="preview-button" className="flex h-11 items-center justify-center rounded-lg bg-brand font-semibold text-brand-foreground">
          {t.previewButton}
        </div>
      </div>
    </div>
  );
}

function SettingsForm({ org, onSaved }: { org: AdminOrganizationFull; onSaved: (o: AdminOrganizationFull) => void }) {
  const [name, setName] = useState(org.name);
  const [phone, setPhone] = useState(() => sanitizeLocalPhone(org.phone.replace(/\D/g, "").slice(-10)));
  const [address, setAddress] = useState(org.address);
  const [city, setCity] = useState(org.city);
  const [extraPhone, setExtraPhone] = useState(() => sanitizeLocalPhone((org.extra_phone ?? "").replace(/\D/g, "").slice(-10)));
  const [whatsapp, setWhatsapp] = useState(org.whatsapp ? `+${org.whatsapp}` : "");
  const [instagram, setInstagram] = useState(org.instagram ?? "");
  const [website, setWebsite] = useState(org.website ?? "");
  const [brand, setBrand] = useState(org.theme.brand ?? "");
  const [radius, setRadius] = useState<AdminTheme["radius"]>(org.theme.radius);
  const [logo, setLogo] = useState(org.theme.logo_url ?? "");
  const [banner, setBanner] = useState(org.theme.banner_url ?? "");
  const [timezone, setTimezone] = useState(org.timezone);
  const [autoConfirm, setAutoConfirm] = useState(org.auto_confirm);
  const [timeoutMinutes, setTimeoutMinutes] = useState(String(org.pending_timeout_minutes));
  const [timeoutAction, setTimeoutAction] = useState(org.pending_timeout_action);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [tzChanged, setTzChanged] = useState(false);
  const [busy, setBusy] = useState(false);

  const touch = <T,>(set: (v: T) => void) => (v: T) => {
    setSaved(false);
    set(v);
  };
  const colorValue = useMemo(() => (parseHex(brand) ? normalizeBrand(brand).toLowerCase() : "#ffc400"), [brand]);

  const submit = async () => {
    const e: Errors = {};
    if (name.trim().length < 2) e.name = t.errors.name;
    if (!isCompletePhone(phone)) e.phone = t.errors.phone;
    if (address.trim().length < 2) e.address = t.errors.address;
    if (city.trim().length < 2) e.city = t.errors.city;
    if (brand && !parseHex(brand)) e.brand = t.brandInvalid;
    if (extraPhone && !isCompletePhone(extraPhone)) e.extraPhone = t.errors.extraPhone;
    const waDigits = whatsapp.replace(/\D/g, "");
    if (whatsapp.trim() && (waDigits.length < 8 || waDigits.length > 15)) e.whatsapp = t.errors.whatsapp;
    const minutes = Number(timeoutMinutes);
    if (!autoConfirm && !(Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440)) e.timeout = t.pendingMinutesInvalid;
    setErrors(e);
    setFormError(null);
    setSaved(false);
    if (Object.keys(e).length) return;

    setBusy(true);
    try {
      const updated = await updateOrganization({
        name: name.trim(),
        phone: toE164(phone),
        address: address.trim(),
        city: city.trim(),
        // Пустое поле = очистить контакт; формат окончательно проверяет и нормализует сервер
        extra_phone: extraPhone ? toE164(extraPhone) : null,
        whatsapp: whatsapp.trim() || null,
        instagram: instagram.trim() || null,
        website: website.trim() || null,
        auto_confirm: autoConfirm,
        // Таймаут важен только при ручном подтверждении; при автоподтверждении оставляем сохранённые значения
        ...(autoConfirm ? {} : { pending_timeout_minutes: minutes, pending_timeout_action: timeoutAction }),
        // Присылаем только при смене: у СТО со «старым» поясом вне списка иначе любое сохранение давало бы 422
        ...(timezone !== org.timezone ? { timezone } : {}),
        theme: {
          brand: brand ? normalizeBrand(brand).toLowerCase() : null,
          radius,
          logo_url: logo || null,
          banner_url: banner || null,
        },
      });
      setSaved(true);
      setTzChanged(updated.timezone !== org.timezone);
      onSaved(updated);
    } catch (err) {
      const apiErr = err as ApiError;
      const mapped: Errors = {};
      for (const [k, v] of Object.entries(apiErr.fieldErrors ?? {})) if (SERVER_FIELD[k]) mapped[SERVER_FIELD[k]] = v;
      if (apiErr.status === 409) setErrors({ timezone: apiErr.message }); // есть активные будущие записи
      else if (Object.keys(mapped).length) setErrors(mapped);
      else setFormError(`${ta.common.saveFailed}: ${apiErr.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
      <form
        noValidate
        className="space-y-6"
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
              <div className="relative">
                <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-base font-medium">+7</span>
                <Input
                  id={id}
                  type="tel"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="701 123 45 67"
                  aria-describedby={describedBy}
                  invalid={invalid}
                  className="pl-11"
                  value={formatLocalPhone(phone)}
                  onChange={(e) => touch(setPhone)(sanitizeLocalPhone(e.target.value, phone))}
                />
              </div>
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
                {TIMEZONES.map((z) => (
                  <option key={z.value} value={z.value}>
                    {z.label}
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
              <div className="relative">
                <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-base font-medium">+7</span>
                <Input
                  id={id}
                  type="tel"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="701 123 45 67"
                  aria-describedby={describedBy}
                  invalid={invalid}
                  className="pl-11"
                  value={formatLocalPhone(extraPhone)}
                  onChange={(e) => touch(setExtraPhone)(sanitizeLocalPhone(e.target.value, extraPhone))}
                />
              </div>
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
              <Field label={t.pendingMinutes} error={errors.timeout}>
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
                  aria-label={`${t.brand} (палитра)`}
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

        {formError && <Alert>{formError}</Alert>}
        {saved && <Alert tone="info">{ta.common.saved}</Alert>}
        {saved && tzChanged && <Alert tone="info">{t.timezoneChanged}</Alert>}
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? ta.common.saving : ta.common.save}
        </Button>
      </form>

      <aside className="lg:sticky lg:top-32 lg:self-start">
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">{t.preview}</h2>
        <Preview name={name} address={address} brand={brand} radius={radius} logo={logo} banner={banner} />
        <p className="mt-2 break-all text-xs text-muted-foreground">
          {t.link}: {window.location.origin}/b/{org.slug}
        </p>
      </aside>
    </div>
  );
}

export default function SettingsPage() {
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
