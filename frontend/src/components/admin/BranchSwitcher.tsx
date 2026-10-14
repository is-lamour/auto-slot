import { ChevronDown } from "lucide-react";
import { useId } from "react";
import { useTa } from "@/lib/useTa";
import type { BranchRef } from "@/types";

interface Props {
  branches: BranchRef[];
  activeId: string;
  onChange: (id: string) => void;
}

/** Переключатель филиалов владельца сети. Меняет контекст расписания и остальных разделов кабинета. */
export function BranchSwitcher({ branches, activeId, onChange }: Props) {
  const ta = useTa();
  const id = useId();
  return (
    <div className="relative min-w-0">
      <label htmlFor={id} className="sr-only">
        {ta.branch.label}
      </label>
      <select
        id={id}
        value={activeId}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full max-w-full cursor-pointer appearance-none truncate rounded-md border border-border bg-surface pl-3 pr-9 text-base font-semibold hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/15"
      >
        {branches.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
    </div>
  );
}
