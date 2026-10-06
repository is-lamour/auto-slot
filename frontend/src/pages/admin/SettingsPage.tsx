import { MapPin } from "lucide-react";
import { useMemo, useState } from "react";
import { getOrganization, updateOrganization } from "@/api/admin";
import type { ApiError } from "@/api/client";
import { PageHeader, ResourceGate } from "@/components/admin/ResourceGate";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { ta } from "@/lib/adminStrings";
import { cn } from "@/lib/cn";
import { formatLocalPhone, isCompletePhone, sanitizeLocalPhone, toE164 } from "@/lib/phone";
import { parseHex, themeStyle } from "@/lib/theme";
import { useResource } from "@/lib/useResource";
import type { AdminOrganizationFull, AdminTheme } from "@/types";

const t = ta.settings;
const RADII: NonNullable<AdminTheme["radius"]>[] = ["sharp", "soft", "round"];
const HTTPS = /^https:\/\/[^\s"'<>]+$/;

type Errors = Partial<Record<"name" | "phone" | "address" | "city" | "brand" | "logo" | "banner", string>>;
const SERVER_FIELD: Record<string, keyof Errors> = {
  name: "name",
  phone: "phone",
  address: "address",
  city: "city",
  brand: "brand",
  logo_url: "logo",
  banner_url: "banner",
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
      {HTTPS.test(banner) && <img src={banner} alt="" className="h-24 w-full object-cover" />}
      <div className="space-y-3 p-4">
        <div>
          {HTTPS.test(logo) && <img src={logo} alt="" className="mb-2 h-8 w-auto max-w-[8rem] object-contain object-left" />}
          <p data-testid="preview-name" className="text-lg font-semibold leading-tight">{name || "—"}</p>
          <p className="mt-1 flex items-start gap-1.5 text-sm text-muted-foreground">
            <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{address || "—"}</span>
          </p>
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
  const [brand, setBrand] = useState(org.theme.brand ?? "");
  const [radius, setRadius] = useState<AdminTheme["radius"]>(org.theme.radius);
  const [logo, setLogo] = useState(org.theme.logo_url ?? "");
  const [banner, setBanner] = useState(org.theme.banner_url ?? "");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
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
    if (logo && !HTTPS.test(logo)) e.logo = t.urlInvalid;
    if (banner && !HTTPS.test(banner)) e.banner = t.urlInvalid;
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
        theme: {
          brand: brand ? normalizeBrand(brand).toLowerCase() : null,
          radius,
          logo_url: logo || null,
          banner_url: banner || null,
        },
      });
      setSaved(true);
      onSaved(updated);
    } catch (err) {
      const apiErr = err as ApiError;
      const mapped: Errors = {};
      for (const [k, v] of Object.entries(apiErr.fieldErrors ?? {})) if (SERVER_FIELD[k]) mapped[SERVER_FIELD[k]] = v;
      if (Object.keys(mapped).length) setErrors(mapped);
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

          <Field label={t.logo} aside={ta.common.optional} hint={t.urlHint} error={errors.logo}>
            {({ id, describedBy, invalid }) => (
              <Input id={id} type="url" autoComplete="off" placeholder="https://" aria-describedby={describedBy} invalid={invalid} value={logo} onChange={(e) => touch(setLogo)(e.target.value.trim())} />
            )}
          </Field>
          <Field label={t.banner} aside={ta.common.optional} hint={t.urlHint} error={errors.banner}>
            {({ id, describedBy, invalid }) => (
              <Input id={id} type="url" autoComplete="off" placeholder="https://" aria-describedby={describedBy} invalid={invalid} value={banner} onChange={(e) => touch(setBanner)(e.target.value.trim())} />
            )}
          </Field>
        </section>

        {formError && <Alert>{formError}</Alert>}
        {saved && <Alert tone="info">{ta.common.saved}</Alert>}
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
