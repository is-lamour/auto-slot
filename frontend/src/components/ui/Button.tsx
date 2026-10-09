import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";
import { Spinner } from "./Spinner";

type Variant = "primary" | "outline" | "ghost" | "danger";
type Size = "md" | "lg";

/* [.client-ui_&] — оформление только внутри клиентской части (страница записи и талон): тени и «нажатие» */
const variants: Record<Variant, string> = {
  primary:
    "bg-brand text-brand-foreground font-semibold hover:brightness-95 active:brightness-90 disabled:bg-muted disabled:text-muted-foreground disabled:brightness-100 " +
    "[.client-ui_&]:shadow-btn [.client-ui_&]:hover:-translate-y-px [.client-ui_&]:active:translate-y-0 [.client-ui_&]:active:scale-[0.98] [.client-ui_&]:disabled:translate-y-0 [.client-ui_&]:disabled:shadow-none",
  outline:
    "border border-border bg-surface font-medium hover:bg-muted [.client-ui_&]:shadow-card [.client-ui_&]:active:scale-[0.98]",
  ghost: "font-medium hover:bg-muted [.client-ui_&]:active:scale-[0.98]",
  danger:
    "bg-danger text-background font-semibold hover:brightness-95 active:brightness-90 disabled:bg-muted disabled:text-muted-foreground disabled:brightness-100",
};
const sizes: Record<Size, string> = { md: "h-11 px-4 text-[15px]", lg: "h-12 px-5 text-base" };

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  /** Идёт запрос: кнопка заблокирована, слева крутится индикатор */
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "lg", loading = false, className, type = "button", disabled, children, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-lg [&_svg]:shrink-0 transition-[background-color,filter,transform,box-shadow] duration-200 disabled:cursor-not-allowed",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
});
