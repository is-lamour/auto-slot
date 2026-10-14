import { NavLink } from "react-router-dom";
import { useTa } from "@/lib/useTa";
import { cn } from "@/lib/cn";

const TABS = [
  { to: "/admin", end: true, labelKey: "tabDay" },
  { to: "/admin/history", end: false, labelKey: "tabHistory" },
] as const;

/** Переключатель «По дням / История» на экране записей. */
export function BookingsTabs() {
  const ta = useTa();
  return (
    <nav aria-label={ta.bookings.tabsLabel} className="flex gap-1 rounded-lg bg-muted p-1">
      {TABS.map(({ to, end, labelKey }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          replace
          className={({ isActive }) =>
            cn(
              "flex h-10 flex-1 items-center justify-center rounded-md text-sm font-medium transition-colors",
              isActive ? "bg-surface text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            )
          }
        >
          {ta.bookings[labelKey]}
        </NavLink>
      ))}
    </nav>
  );
}
