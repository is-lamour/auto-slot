import { Car } from "lucide-react";
import { cn } from "@/lib/cn";

/** Баннер СТО; если не загружен — фирменная заливка цветом бренда (берёт --brand со страницы). */
export function OrgBanner({ src, className }: { src?: string | null; className?: string }) {
  if (src) return <img src={src} alt="" className={cn("h-32 w-full rounded-lg object-cover shadow-card ring-1 ring-black/5", className)} />;
  return (
    <div
      data-testid="default-banner"
      aria-hidden
      className={cn("relative h-32 w-full overflow-hidden rounded-lg bg-brand shadow-card ring-1 ring-black/5", className)}
    >
      <div className="absolute inset-0 bg-gradient-to-br from-white/35 via-transparent to-black/30" />
      <div className="absolute -left-6 -top-10 size-40 rounded-full bg-white/15 blur-2xl" />
      <div className="absolute -right-8 bottom-0 size-36 rounded-full bg-black/10 blur-2xl" />
      <Car className="absolute -bottom-3 right-4 size-28 text-brand-foreground/55" strokeWidth={1.1} />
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
