import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { COUNTRIES, detectInternational, formatPhone, getCountry, sanitizePhone, type CountryId } from "@/lib/phone";

interface Props {
  id: string;
  name?: string;
  country: CountryId;
  /** Цифры без кода страны (у «Другой страны» — полный номер с кодом) */
  digits: string;
  onChange: (next: { country: CountryId; digits: string }) => void;
  invalid?: boolean;
  describedBy?: string;
  autoComplete?: string;
  enterKeyHint?: "next" | "done";
}

/** Телефон с выбором кода страны. Вставка «+996 555…» сама переключает страну. */
export function PhoneInput({ id, name, country, digits, onChange, invalid, describedBy, autoComplete = "off", enterKeyHint }: Props) {
  const { t } = useTranslation("common");
  const c = getCountry(country);

  return (
    <div
      className={cn(
        "flex h-12 w-full items-stretch overflow-hidden rounded-lg border bg-surface shadow-sm shadow-foreground/[0.03] transition",
        "focus-within:border-foreground focus-within:ring-2 focus-within:ring-foreground/15",
        invalid ? "border-danger" : "border-border",
      )}
    >
      <div className="relative flex shrink-0 items-center gap-1.5 border-r border-border bg-muted/70 pl-3 pr-2 text-base font-medium transition-colors hover:bg-muted">
        <span aria-hidden className="text-lg leading-none">
          {c.flag}
        </span>
        <span aria-hidden className="tabular-nums">
          +{c.code}
        </span>
        <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
        <select
          aria-label={t("phone.countryCode")}
          value={country}
          onChange={(e) => {
            const next = e.target.value as CountryId;
            onChange({ country: next, digits: sanitizePhone(next, digits) });
          }}
          className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
        >
          {COUNTRIES.map((o) => (
            <option key={o.id} value={o.id}>
              {o.flag} {t(`countries.${o.id}`)}
              {o.code ? ` +${o.code}` : ""}
            </option>
          ))}
        </select>
      </div>
      <input
        id={id}
        name={name}
        type="tel"
        inputMode="numeric"
        autoComplete={autoComplete}
        enterKeyHint={enterKeyHint}
        placeholder={c.national === null ? t("phone.otherPlaceholder") : c.placeholder}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        value={formatPhone(country, digits)}
        onChange={(e) => {
          const pasted = detectInternational(e.target.value);
          if (pasted && pasted.country !== country) onChange(pasted);
          else onChange({ country, digits: sanitizePhone(country, e.target.value, digits) });
        }}
        className="min-w-0 flex-1 bg-transparent px-3 text-base placeholder:text-muted-foreground/70 focus:outline-none"
      />
    </div>
  );
}
