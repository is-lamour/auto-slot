import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";

type Tone = "success" | "error" | "info";

interface ToastItem {
  id: number;
  tone: Tone;
  message: string;
}

interface ToastApi {
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
}

// Без провайдера (изолированные тесты компонентов) тосты молча не показываются, а не роняют страницу
const noop = () => {};
const ToastContext = createContext<ToastApi>({ success: noop, error: noop, info: noop });

export const useToast = () => useContext(ToastContext);

const LIFETIME_MS: Record<Tone, number> = { success: 4000, info: 4000, error: 7000 };
const MAX_VISIBLE = 4;

const ICONS = { success: CheckCircle2, error: AlertCircle, info: Info } as const;
const TONE_CLASS: Record<Tone, string> = {
  success: "border-success/40 [&_svg:first-child]:text-success",
  error: "border-danger/40 [&_svg:first-child]:text-danger",
  info: "border-border [&_svg:first-child]:text-muted-foreground",
};

/** Всплывающие уведомления об итогах действий. Наверху по центру на телефоне (клавиатура не перекроет),
    справа внизу на широком экране. Зона aria-live: скринридер зачитывает новое сообщение сам. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const { t: tr } = useTranslation("common");
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setItems((list) => list.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (tone: Tone, message: string) => {
      const id = ++seq.current;
      setItems((list) => [...list.slice(-(MAX_VISIBLE - 1)), { id, tone, message }]);
      timers.current.set(id, setTimeout(() => dismiss(id), LIFETIME_MS[tone]));
    },
    [dismiss],
  );

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((timer) => clearTimeout(timer));
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      success: (m) => push("success", m),
      error: (m) => push("error", m),
      info: (m) => push("info", m),
    }),
    [push],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed inset-x-0 top-[max(0.75rem,env(safe-area-inset-top))] z-[60] flex flex-col items-center gap-2 px-4 sm:inset-x-auto sm:bottom-4 sm:right-4 sm:top-auto sm:items-end"
      >
        {items.map((t) => {
          const Icon = ICONS[t.tone];
          return (
            <div
              key={t.id}
              role={t.tone === "error" ? "alert" : "status"}
              className={cn(
                "pointer-events-auto flex w-full max-w-sm animate-fade-up items-start gap-3 rounded-lg border bg-background px-3.5 py-3 text-sm shadow-lg",
                TONE_CLASS[t.tone],
              )}
            >
              <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
              <p className="min-w-0 flex-1 break-words">{t.message}</p>
              <button
                type="button"
                aria-label={tr("toastClose")}
                onClick={() => dismiss(t.id)}
                className="-m-1 flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
