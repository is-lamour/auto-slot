import { AlertCircle, Info } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export function Alert({
  tone = "danger",
  children,
  action,
}: {
  tone?: "danger" | "info";
  children: ReactNode;
  action?: ReactNode;
}) {
  const Icon = tone === "danger" ? AlertCircle : Info;
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-3 rounded-lg border px-3.5 py-3 text-sm",
        tone === "danger" ? "border-danger/40 bg-danger/10" : "border-border bg-muted",
      )}
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", tone === "danger" ? "text-danger" : "text-muted-foreground")} aria-hidden />
      <div className="flex-1">{children}</div>
      {action}
    </div>
  );
}
