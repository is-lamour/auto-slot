import { Check, Clock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { formatDuration, formatPrice } from "@/lib/format";
import type { ServicePublic } from "@/types";

export function StepService({
  services,
  currency,
  selectedId,
  onSelect,
}: {
  services: ServicePublic[];
  currency?: string;
  selectedId?: string;
  onSelect: (s: ServicePublic) => void;
}) {
  const { t } = useTranslation("client");
  if (services.length === 0) {
    return <p className="rounded-lg border border-border bg-surface p-5 text-sm text-muted-foreground shadow-card">{t("noServices")}</p>;
  }
  return (
    <ul role="list" className="space-y-2.5">
      {services.map((s, i) => {
        const selected = s.id === selectedId;
        return (
          <li key={s.id} className="animate-fade-up" style={{ animationDelay: `${Math.min(i, 8) * 45}ms` }}>
            <button
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(s)}
              className={cn(
                "group relative flex w-full items-start gap-3.5 rounded-lg border bg-surface p-4 text-left shadow-card transition duration-200",
                "hover:-translate-y-0.5 hover:shadow-lift active:translate-y-0 active:scale-[0.99]",
                selected ? "border-brand bg-brand/[0.07] ring-2 ring-brand/70" : "border-border",
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[1.0625rem] font-semibold leading-snug tracking-tight">{s.name}</span>
                {s.description && <span className="mt-1 block text-sm leading-snug text-muted-foreground">{s.description}</span>}
                <span className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
                  <Clock className="size-3.5" aria-hidden />
                  {formatDuration(s.duration_minutes)}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-2.5">
                <span className="text-[1.0625rem] font-semibold tracking-tight">{formatPrice(s.price, currency)}</span>
                <span
                  aria-hidden
                  className={cn(
                    "flex size-6 items-center justify-center rounded-full border transition-colors duration-200",
                    selected ? "border-brand bg-brand text-brand-foreground" : "border-border text-transparent group-hover:border-foreground/30",
                  )}
                >
                  <Check className={cn("size-3.5", selected && "animate-pop")} strokeWidth={3} />
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
