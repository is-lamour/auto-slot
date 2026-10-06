import type { ReactNode } from "react";

/** Липкая нижняя панель: слева — что выбрано, справа — главное действие. */
export function BottomBar({ summary, children }: { summary?: ReactNode; children: ReactNode }) {
  return (
    <div className="sticky bottom-0 -mx-4 border-t border-border bg-surface/95 px-4 pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-3 shadow-[0_-8px_24px_-12px_rgb(0_0_0/0.18)] backdrop-blur">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">{summary}</div>
        {children}
      </div>
    </div>
  );
}
