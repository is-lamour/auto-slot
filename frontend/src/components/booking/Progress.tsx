import { cn } from "@/lib/cn";
import { t } from "@/lib/strings";

export type Step = "service" | "time" | "details";
export const STEPS: Step[] = ["service", "time", "details"];

export function Progress({ current }: { current: Step }) {
  const idx = STEPS.indexOf(current);
  return (
    <nav aria-label="Шаги записи" className="pb-5">
      <ol className="grid grid-cols-3 gap-1.5">
        {STEPS.map((s, i) => (
          <li key={s} aria-current={i === idx ? "step" : undefined}>
            <div className={cn("h-1 rounded-full transition-colors", i <= idx ? "bg-brand" : "bg-foreground/15")} />
            <span className={cn("mt-1.5 block text-xs", i === idx ? "font-semibold" : "text-muted-foreground")}>
              {t.steps[s]}
            </span>
          </li>
        ))}
      </ol>
    </nav>
  );
}
