import { CalendarPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { googleCalendarUrl } from "@/lib/calendar";
import { type IcsEvent, addToCalendar } from "@/lib/ics";
import { isMobile } from "@/lib/platform";

/** «В календарь»: меню из двух пунктов — Google Календарь (ссылка, без файла) и .ics (на телефоне — через системный лист). */
export function CalendarMenu({ event }: { event: IcsEvent }) {
  const { t } = useTranslation("client");
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: Event) => root.current && !root.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const item = "flex h-11 w-full items-center rounded-md px-3 text-left text-[15px] font-medium transition-colors hover:bg-muted";

  return (
    <div ref={root} className="relative">
      <Button variant="outline" className="w-full" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <CalendarPlus className="size-4" aria-hidden />
        {t("calendar.button")}
      </Button>
      {open && (
        <div
          role="menu"
          aria-label={t("addToCalendar")}
          className="absolute bottom-full right-0 z-30 mb-2 w-64 rounded-lg border border-border bg-surface p-1 text-foreground shadow-lg"
        >
          <a
            role="menuitem"
            href={googleCalendarUrl(event)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setOpen(false)}
            className={item}
          >
            {t("calendar.google")}
          </a>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              void addToCalendar(event);
            }}
            className={item}
          >
            {isMobile() ? t("calendar.phone") : t("calendar.ics")}
          </button>
        </div>
      )}
    </div>
  );
}
