import { Car } from "lucide-react";
import { cn } from "@/lib/cn";

/** Баннер СТО; если не загружен — фирменная заливка цветом бренда (берёт --brand со страницы). */
export function OrgBanner({ src, className }: { src?: string | null; className?: string }) {
  if (src) return <img src={src} alt="" className={cn("h-28 w-full rounded-lg object-cover", className)} />;
  return (
    <div
      data-testid="default-banner"
      aria-hidden
      className={cn("relative h-28 w-full overflow-hidden rounded-lg bg-brand", className)}
    >
      <div className="absolute inset-0 bg-gradient-to-br from-white/30 via-transparent to-black/30" />
      <Car className="absolute -bottom-2 right-3 size-24 text-brand-foreground/60" strokeWidth={1.25} />
    </div>
  );
}

/** Логотип СТО; если не загружен — круг с первой буквой названия. */
export function OrgLogo({ src, name, className }: { src?: string | null; name: string; className?: string }) {
  if (src) return <img src={src} alt="" className={cn("h-11 w-auto max-w-[8rem] shrink-0 object-contain object-left", className)} />;
  const letter = name.trim().charAt(0).toUpperCase() || "A";
  return (
    <span
      data-testid="default-logo"
      aria-hidden
      className={cn(
        "flex size-11 shrink-0 items-center justify-center rounded-full bg-brand text-xl font-bold text-brand-foreground",
        className,
      )}
    >
      {letter}
    </span>
  );
}
