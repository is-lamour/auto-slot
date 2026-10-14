import { X } from "lucide-react";
import { useEffect, useId, useState, type CSSProperties, type FocusEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

interface Props {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}

/** Видимая область экрана без экранной клавиатуры. dvh клавиатуру не учитывает: нижняя шторка с кнопками
    уезжала под неё. null — visualViewport недоступен, остаются обычные единицы. */
function useVisibleViewport(): CSSProperties | undefined {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => setBox({ top: vv.offsetTop, height: vv.height });
    sync();
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    return () => {
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
    };
  }, []);
  return box ? { top: box.top, height: box.height } : undefined;
}

/** Нижняя шторка на телефоне, окно по центру на широком экране. Шторка подстраивается под клавиатуру,
    поле в фокусе прокручивается в видимую часть, кнопки футера остаются на виду. */
export function Modal({ title, onClose, children, footer }: Props) {
  const { t } = useTranslation("common");
  const titleId = useId();
  const viewport = useVisibleViewport();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  // Клавиатура выезжает не сразу: ждём, пока шторка уменьшится, и только тогда показываем поле
  function keepFieldVisible(e: FocusEvent<HTMLDivElement>) {
    const el = e.target;
    if (!(el instanceof HTMLElement) || !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
    setTimeout(() => {
      if (typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 300);
  }

  return (
    <div
      className="fixed inset-x-0 top-0 z-40 flex h-dvh items-end justify-center bg-black/50 sm:items-center sm:p-4"
      style={viewport}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex max-h-[92%] w-full max-w-lg flex-col rounded-t-2xl bg-background shadow-xl ring-1 ring-border sm:rounded-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <h2 id={titleId} className="min-w-0 break-words text-lg font-semibold">
            {title}
          </h2>
          <button
            type="button"
            aria-label={t("close")}
            onClick={onClose}
            className="flex size-10 shrink-0 items-center justify-center rounded-md hover:bg-muted"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4" onFocusCapture={keepFieldVisible}>
          {children}
        </div>
        {footer && (
          <div className="border-t border-border px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">{footer}</div>
        )}
      </div>
    </div>
  );
}
