import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

/** Прогрессивное форматирование: 123ABC02 → «123 ABC 02». */
export function formatPlate(normalized: string): string {
  const m = /^(\d{0,3})([A-ZА-Я]{0,3})(\d{0,2})/.exec(normalized);
  return m ? m.slice(1).filter(Boolean).join(" ") : normalized;
}

const Strip = () => (
  <div
    aria-hidden
    className="flex w-9 shrink-0 flex-col items-center justify-center gap-0.5 bg-[#1766c9] text-white"
  >
    <span className="size-2.5 rounded-full bg-[#f7c600]" />
    <span className="text-[10px] font-bold leading-none tracking-wide">KZ</span>
  </div>
);

/** Поле госномера, нарисованное как казахстанская табличка: вводите прямо «на номере». */
export const PlateInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function PlateInput(
  { className, value, ...props },
  ref,
) {
  return (
    <div
      className={cn(
        // Табличка всегда светлая — как настоящая — и в тёмной теме
        "flex h-14 w-full max-w-[17rem] overflow-hidden rounded-md border-2 border-[#1b1e22] bg-white text-[#1b1e22]",
        "focus-within:ring-2 focus-within:ring-foreground focus-within:ring-offset-2 focus-within:ring-offset-background",
        className,
      )}
    >
      <Strip />
      <input
        ref={ref}
        value={value}
        placeholder="123 ABC 02"
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
        maxLength={14}
        className="min-w-0 flex-1 bg-transparent px-3 text-center text-2xl font-bold uppercase tracking-[0.14em] placeholder:font-semibold placeholder:text-[#1b1e22]/25 focus:outline-none"
        {...props}
      />
    </div>
  );
});

/** Статичная табличка для экрана подтверждения. */
export function PlateBadge({ plate }: { plate: string }) {
  return (
    <span className="inline-flex h-7 overflow-hidden rounded-[5px] border-[1.5px] border-[#1b1e22] bg-white align-middle text-[#1b1e22]">
      <span className="flex w-5 items-center justify-center bg-[#1766c9] text-[8px] font-bold text-white">KZ</span>
      <span className="px-2 text-sm font-bold uppercase leading-[1.55rem] tracking-[0.1em]">{formatPlate(plate)}</span>
    </span>
  );
}
