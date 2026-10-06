import { Check, Clock } from "lucide-react";
import { cn } from "@/lib/cn";
import { formatDuration, formatPrice } from "@/lib/format";
import { t } from "@/lib/strings";
import type { ServicePublic } from "@/types";

export function StepService({
  services,
  selectedId,
  onSelect,
}: {
  services: ServicePublic[];
  selectedId?: string;
  onSelect: (s: ServicePublic) => void;
}) {
  if (services.length === 0) {
    return <p className="rounded-lg border border-border bg-surface p-4 text-sm text-muted-foreground">{t.noServices}</p>;
  }
  return (
    <ul role="list" className="overflow-hidden rounded-lg border border-border bg-surface">
      {services.map((s) => {
        const selected = s.id === selectedId;
        return (
          <li key={s.id} className="border-b border-border last:border-b-0">
            <button
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(s)}
              className={cn(
                "relative flex w-full items-start gap-3 px-4 py-3.5 text-left transition-colors",
                selected ? "bg-brand/15" : "hover:bg-muted",
              )}
            >
              <span
                aria-hidden
                className={cn("absolute inset-y-0 left-0 w-1 transition-colors", selected ? "bg-brand" : "bg-transparent")}
              />
              <span className="min-w-0 flex-1">
                <span className="block font-medium leading-snug">{s.name}</span>
                {s.description && <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{s.description}</span>}
                <span className="mt-1.5 flex items-center gap-1 text-sm text-muted-foreground">
                  <Clock className="size-3.5" aria-hidden />
                  {formatDuration(s.duration_minutes)}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1.5">
                <span className="font-semibold">{formatPrice(s.price)}</span>
                <Check className={cn("size-4 transition-opacity", selected ? "opacity-100" : "opacity-0")} aria-hidden />
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
