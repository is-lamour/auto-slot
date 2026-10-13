import { cn } from "@/lib/cn";

/** Статичная казахстанская табличка для демо-карточек (как PlateInput, но без ввода). Всегда светлая, как настоящая. */
export function KzPlateStatic({ value = "123 ABC 02", className }: { value?: string; className?: string }) {
  return (
    <div className={cn("flex h-11 w-44 overflow-hidden rounded-md border-2 border-[#1b1e22] bg-white text-[#1b1e22]", className)}>
      <div className="flex w-8 shrink-0 flex-col items-center justify-center gap-0.5 bg-[#1766c9] text-white">
        <span className="size-2 rounded-full bg-[#f7c600]" />
        <span className="text-[9px] font-bold leading-none tracking-wide">KZ</span>
      </div>
      <span className="flex flex-1 items-center justify-center text-lg font-bold tracking-widest">{value}</span>
    </div>
  );
}
