import { Ellipsis } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Spinner } from "@/components/ui/Spinner";
import { cn } from "@/lib/cn";

export interface MenuItem {
  label: string;
  /** Полное имя для скринридера и тестов, например «Ссылки привязки: Нур Авто» */
  ariaLabel?: string;
  icon?: ReactNode;
  onSelect: () => void;
  /** Красный пункт (удаление): отделяется чертой */
  danger?: boolean;
  disabled?: boolean;
  /** Пояснение под названием; у заблокированного пункта — почему он недоступен (на телефоне нет hover) */
  hint?: string;
}

interface Props {
  /** Имя кнопки «•••», например «Действия: Нур Авто» */
  label: string;
  items: MenuItem[];
  /** Идёт действие из меню: на кнопке крутится индикатор */
  busy?: boolean;
  className?: string;
}

const GAP = 6;
const MARGIN = 8;

/** Меню «•••» с вторичными действиями строки. Список рисуется в body с position: fixed: ни `overflow-x-auto`
    таблицы, ни липкая колонка его не обрежут и не перекроют. WAI-ARIA menu button: стрелки, Home/End, Esc, Tab. */
export function ActionMenu({ label, items, busy = false, className }: Props) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const close = useCallback((returnFocus = true) => {
    setOpen(false);
    setPos(null);
    if (returnFocus) trigger.current?.focus();
  }, []);

  // Позиция: по правому краю кнопки, под ней; не помещается снизу — над ней; всегда внутри экрана
  useLayoutEffect(() => {
    if (!open || !trigger.current || !menu.current) return;
    const t = trigger.current.getBoundingClientRect();
    const m = menu.current.getBoundingClientRect();
    const left = Math.min(Math.max(MARGIN, t.right - m.width), window.innerWidth - m.width - MARGIN);
    const below = t.bottom + GAP;
    const top = below + m.height + MARGIN <= window.innerHeight ? below : Math.max(MARGIN, t.top - GAP - m.height);
    setPos({ top, left });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: Event) => {
      const target = e.target as Node;
      if (!menu.current?.contains(target) && !trigger.current?.contains(target)) close(false);
    };
    // Меню привязано к позиции кнопки: при прокрутке страницы или таблицы проще закрыть, чем «ехать» за ней
    const onMove = (e: Event) => {
      if (!(e.target instanceof Node && menu.current?.contains(e.target))) close(false);
    };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [open, close]);

  // Фокус на первый пункт — когда меню уже показано (у скрытого элемента focus() ничего не делает)
  const shown = open && pos !== null;
  useEffect(() => {
    if (shown) menu.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
  }, [shown]);

  function onMenuKey(e: KeyboardEvent<HTMLDivElement>) {
    const nodes = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? [])];
    const at = nodes.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      nodes[(i + nodes.length) % nodes.length]?.focus();
    };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(nodes.length - 1);
    else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation(); // Escape не должен закрыть ещё и окно под меню
      close();
    } else if (e.key === "Tab") close(false);
  }

  function onTriggerKey(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
    }
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-busy={busy || undefined}
        disabled={busy}
        onClick={() => (open ? close() : setOpen(true))}
        onKeyDown={onTriggerKey}
        className={cn(
          "inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-border bg-surface transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60",
          className,
        )}
      >
        {busy ? <Spinner /> : <Ellipsis className="size-5" aria-hidden />}
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            id={menuId}
            role="menu"
            aria-label={label}
            onKeyDown={onMenuKey}
            style={{ top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? "visible" : "hidden" }}
            className="fixed z-50 w-[min(18rem,calc(100vw-1rem))] rounded-lg border border-border bg-surface p-1 text-foreground shadow-lg"
          >
            {items.map((item, i) => (
              <div key={item.label}>
                {item.danger && i > 0 && <div role="separator" className="my-1 h-px bg-border" />}
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  aria-label={item.ariaLabel}
                  aria-disabled={item.disabled || undefined}
                  onClick={() => {
                    if (item.disabled) return;
                    close();
                    item.onSelect();
                  }}
                  className={cn(
                    "flex min-h-11 w-full items-center gap-3 rounded-md px-3 py-2 text-left text-[15px] font-medium transition-colors focus:outline-none focus-visible:bg-muted",
                    item.disabled ? "cursor-not-allowed opacity-60" : "hover:bg-muted",
                    item.danger && "text-danger",
                  )}
                >
                  {item.icon && <span className="shrink-0 [&_svg]:size-4">{item.icon}</span>}
                  <span className="min-w-0">
                    {item.label}
                    {item.hint && <span className="block text-xs font-normal text-muted-foreground">{item.hint}</span>}
                  </span>
                </button>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
