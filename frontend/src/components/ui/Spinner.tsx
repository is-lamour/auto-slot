import { Loader2 } from "lucide-react";
import { cn } from "@/lib/cn";

/** Индикатор «идёт запрос»: декоративный, смысл передаёт aria-busy у кнопки или aria-live рядом. */
export const Spinner = ({ className }: { className?: string }) => (
  <Loader2 aria-hidden className={cn("size-4 animate-spin", className)} />
);
