import type { ReactNode } from "react";
import { ColorSchemeSwitcher } from "@/components/ui/ColorSchemeSwitcher";
import { LanguageSwitcher } from "@/components/ui/LanguageSwitcher";
import { cn } from "@/lib/cn";

/** Верхняя строка клиентских страниц (запись, талон, витрина сети). Слева — необязательная ссылка «назад»,
    справа — выбор языка и цветовой схемы. Есть во всех состояниях страницы, в том числе при загрузке и ошибке. */
export function ClientTopBar({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-h-11 items-center justify-between gap-3 pt-2", className)}>
      <div className="min-w-0 text-sm">{children}</div>
      <div className="flex shrink-0 items-center gap-2">
        <LanguageSwitcher />
        <ColorSchemeSwitcher className="border border-border bg-surface" />
      </div>
    </div>
  );
}
