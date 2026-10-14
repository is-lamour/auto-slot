import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { LANGUAGE_CODES, LANGUAGE_SWITCH_CODES, LANGUAGES, type Language } from "@/lib/language";
import { useLanguage } from "@/lib/useLanguage";

/** Переключатель языка интерфейса.
    - segmented: «RU | ҚАЗ», обе кнопки видны (шапка записи и талона);
    - compact: одна кнопка 44×44 с кодом ДРУГОГО языка («ҚАЗ» / «РУС»), чтобы шапка лендинга не ломалась на 360 px. */
export function LanguageSwitcher({
  variant = "segmented",
  className,
}: {
  variant?: "segmented" | "compact";
  className?: string;
}) {
  const { t } = useTranslation("common");
  const { language, setLanguage } = useLanguage();

  if (variant === "compact") {
    const next: Language = language === "ru" ? "kk" : "ru";
    return (
      <button
        type="button"
        lang={next}
        aria-label={next === "kk" ? t("language.switchToKk") : t("language.switchToRu")}
        onClick={() => setLanguage(next)}
        className={cn(
          "flex size-11 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-[13px] font-semibold tracking-wide text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
          className,
        )}
      >
        {LANGUAGE_SWITCH_CODES[next]}
      </button>
    );
  }

  return (
    <div
      role="group"
      aria-label={t("language.groupLabel")}
      className={cn("flex h-10 shrink-0 items-center gap-0.5 rounded-md border border-border bg-surface p-0.5", className)}
    >
      {LANGUAGES.map((code) => {
        const selected = code === language;
        return (
          <button
            key={code}
            type="button"
            lang={code}
            aria-current={selected ? "true" : undefined}
            aria-label={t(`language.${code}`)}
            onClick={() => setLanguage(code)}
            className={cn(
              "h-full min-w-10 rounded-[5px] px-2 text-[13px] font-semibold tracking-wide transition-colors",
              selected ? "bg-foreground text-surface" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {LANGUAGE_CODES[code]}
          </button>
        );
      })}
    </div>
  );
}
