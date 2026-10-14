import { cn } from "@/lib/cn";
import { useTa } from "@/lib/useTa";
import type { BookingStatus } from "@/types";

const tone: Record<BookingStatus, string> = {
  pending: "bg-brand/20 text-foreground",
  confirmed: "bg-success/15 text-success",
  completed: "bg-muted text-muted-foreground",
  cancelled: "bg-muted text-muted-foreground line-through decoration-1",
  rejected: "bg-danger/10 text-danger",
};

export function StatusBadge({ status }: { status: BookingStatus }) {
  const ta = useTa();
  return (
    <span className={cn("inline-flex shrink-0 items-center rounded-sm px-2 py-0.5 text-xs font-medium", tone[status])}>
      {ta.status[status]}
    </span>
  );
}
