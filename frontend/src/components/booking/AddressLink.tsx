import { MapPin } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { mapLinks } from "@/lib/maps";
import { t } from "@/lib/strings";

/** Адрес-кнопка: по нажатию меню «2ГИС / Яндекс Карты / Google Maps». */
export function AddressLink({
  address,
  city,
  align = "left",
  icon = true,
  className,
}: {
  address: string;
  city?: string;
  align?: "left" | "right";
  icon?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);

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

  return (
    <span ref={root} className="relative inline-block max-w-full">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "flex items-start gap-1.5 text-left underline decoration-muted-foreground/50 decoration-dotted underline-offset-4",
          "transition-colors hover:text-foreground hover:decoration-foreground",
          className,
        )}
      >
        {icon && <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />}
        <span>{address}</span>
      </button>
      {open && (
        <div
          role="menu"
          aria-label={t.maps.open}
          className={cn(
            "absolute z-30 mt-2 w-56 rounded-lg border border-border bg-surface p-1 text-foreground shadow-lg",
            align === "right" ? "right-0" : "left-0",
          )}
        >
          <p className="px-3 pb-1 pt-2 text-xs text-muted-foreground">{t.maps.open}</p>
          {mapLinks(address, city).map((l) => (
            <a
              key={l.id}
              role="menuitem"
              href={l.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpen(false)}
              className="flex h-11 items-center rounded-md px-3 text-[15px] font-medium transition-colors hover:bg-muted"
            >
              {l.label}
            </a>
          ))}
        </div>
      )}
    </span>
  );
}
