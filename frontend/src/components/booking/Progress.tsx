import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";

export type Step = "service" | "time" | "details";
export const STEPS: Step[] = ["service", "time", "details"];

export function Progress({ current }: { current: Step }) {
  const { t } = useTranslation("client");
  const idx = STEPS.indexOf(current);
  return (
    <nav aria-label={t("stepsLabel")} className="pb-6">
      <ol className="grid grid-cols-3 gap-2">
        {STEPS.map((s, i) => (
          <li key={s} aria-current={i === idx ? "step" : undefined}>
            <div className="h-1.5 overflow-hidden rounded-full bg-foreground/10">
              <div
                className={cn(
                  "h-full rounded-full bg-brand transition-[width] duration-500 ease-out",
                  i <= idx ? "w-full" : "w-0",
                )}
              />
            </div>
            <span
              className={cn(
                "mt-2 block text-xs tracking-wide transition-colors",
                i === idx ? "font-semibold text-foreground" : "text-muted-foreground",
              )}
            >
              {t(`steps.${s}`)}
            </span>
          </li>
        ))}
      </ol>
    </nav>
  );
}
