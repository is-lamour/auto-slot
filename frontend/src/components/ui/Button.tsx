import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

type Variant = "primary" | "outline" | "ghost";
type Size = "md" | "lg";

const variants: Record<Variant, string> = {
  primary: "bg-brand text-brand-foreground font-semibold hover:brightness-95 active:brightness-90 disabled:bg-muted disabled:text-muted-foreground disabled:brightness-100",
  outline: "border border-border bg-surface font-medium hover:bg-muted",
  ghost: "font-medium hover:bg-muted",
};
const sizes: Record<Size, string> = { md: "h-11 px-4 text-[15px]", lg: "h-12 px-5 text-base" };

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "lg", className, type = "button", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-lg transition-[background-color,filter] disabled:cursor-not-allowed",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
});
