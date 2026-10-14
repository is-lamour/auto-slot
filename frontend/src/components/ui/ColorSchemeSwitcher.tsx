import { Check, Monitor, Moon, Sun } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { COLOR_SCHEMES } from "@/lib/colorScheme";
import { useColorScheme } from "@/lib/useColorScheme";

const ICONS = { light: Sun, dark: Moon, system: Monitor } as const;

/** Компактный выбор цветовой схемы: кнопка-иконка и меню из трёх пунктов (WAI-ARIA menu button + menuitemradio).
    Иконка на кнопке — текущий выбор пользователя (а не то, во что превратилась «Системная»). */
export function ColorSchemeSwitcher({ className }: { className?: string }) {
  const { t } = useTranslation("common");
  const { colorScheme, setColorScheme } = useColorScheme();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const Icon = ICONS[colorScheme];

  const close = useCallback((returnFocus = true) => {
    setOpen(false);
    if (returnFocus) trigger.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: Event) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  // Фокус — на выбранный пункт, чтобы стрелки начинали с текущего значения
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }, [open]);

  const onMenuKeyDown = (e: KeyboardEvent) => {
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []);
    const i = items.indexOf(document.activeElement as HTMLElement);
    switch (e.key) {
      case "ArrowDown":
        items[(i + 1) % items.length]?.focus();
        break;
      case "ArrowUp":
        items[(i - 1 + items.length) % items.length]?.focus();
        break;
      case "Home":
        items[0]?.focus();
        break;
      case "End":
        items[items.length - 1]?.focus();
        break;
      case "Escape":
        close();
        break;
      case "Tab":
        close(false);
        return;
      default:
        return;
    }
    e.preventDefault();
  };

  return (
    <div ref={wrap} className="relative shrink-0">
      <button
        ref={trigger}
        type="button"
        aria-label={`${t("colorScheme.label")}: ${t(`colorScheme.${colorScheme}`)}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={cn(
          "flex size-10 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
          className,
        )}
      >
        <Icon className="size-5" aria-hidden />
      </button>

      {open && (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label={t("colorScheme.label")}
          onKeyDown={onMenuKeyDown}
          className="absolute right-0 top-full z-50 mt-1.5 min-w-[11rem] rounded-lg border border-border bg-surface p-1 text-foreground shadow-lg"
        >
          {COLOR_SCHEMES.map((scheme) => {
            const ItemIcon = ICONS[scheme];
            const selected = scheme === colorScheme;
            return (
              <button
                key={scheme}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                tabIndex={-1}
                onClick={() => {
                  setColorScheme(scheme);
                  close();
                }}
                className="flex h-11 w-full items-center gap-2.5 rounded-md px-3 text-left text-[15px] transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
              >
                <ItemIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="flex-1">{t(`colorScheme.${scheme}`)}</span>
                {selected && <Check className="size-4 shrink-0" aria-hidden />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
