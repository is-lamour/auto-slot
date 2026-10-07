import type { ReactNode } from "react";

/** Липкая нижняя панель: слева — что выбрано, справа — главное действие. */
export function BottomBar({ summary, children }: { summary?: ReactNode; children: ReactNode }) {
  return (
    <div className="sticky bottom-0 -mx-4 animate-fade-up rounded-t-2xl border-t border-border/80 bg-surface/85 px-5 pb-[max(env(safe-area-inset-bottom),0.875rem)] pt-3.5 shadow-[0_-14px_32px_-18px_rgb(15_23_42/0.28)] backdrop-blur-xl">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">{summary}</div>
        {children}
      </div>
    </div>
  );
}
