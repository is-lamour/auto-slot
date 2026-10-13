import type { AnchorHTMLAttributes } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/cn";

type Variant = "primary" | "outline" | "whatsapp" | "telegram";
type Size = "md" | "lg" | "xl";

const variants: Record<Variant, string> = {
  primary: "bg-brand text-brand-foreground font-semibold shadow-btn hover:brightness-95 active:brightness-90",
  outline: "border border-border bg-surface font-medium shadow-card hover:bg-muted",
  whatsapp: "bg-[#25D366] font-semibold text-[#08210f] hover:brightness-95 active:brightness-90",
  telegram: "bg-[#1a86bb] font-semibold text-white hover:brightness-95 active:brightness-90",
};
const sizes: Record<Size, string> = {
  md: "h-11 px-4 text-[15px]",
  lg: "h-12 px-5 text-base",
  xl: "h-14 px-6 text-base sm:text-lg",
};

export const linkButtonClass = (variant: Variant, size: Size = "lg", className?: string) =>
  cn(
    "inline-flex items-center justify-center gap-2 rounded-lg text-center transition duration-200 active:scale-[0.98] [&_svg]:shrink-0",
    variants[variant],
    sizes[size],
    className,
  );

interface Props extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  href: string;
  variant?: Variant;
  size?: Size;
}

/** Ссылка в виде кнопки. Внутренний путь без target — SPA-переход, остальное — обычный <a>. */
export function LinkButton({ href, variant = "primary", size = "lg", className, children, target, ...rest }: Props) {
  const cls = linkButtonClass(variant, size, className);
  const external = /^https?:/.test(href);
  if (!external && !target && href.startsWith("/")) {
    return (
      <Link to={href} className={cls} {...rest}>
        {children}
      </Link>
    );
  }
  return (
    <a
      href={href}
      className={cls}
      {...(target === "_blank" || external ? { target: "_blank", rel: "noopener noreferrer" } : { target })}
      {...rest}
    >
      {children}
    </a>
  );
}
