import { NavLink } from "react-router-dom";
import { ta } from "@/lib/adminStrings";
import { cn } from "@/lib/cn";

const TABS = [
  { to: "/admin", end: true, label: ta.bookings.tabDay },
  { to: "/admin/history", end: false, label: ta.bookings.tabHistory },
];

/** Переключатель «По дням / История» на экране записей. */
export function BookingsTabs() {
  return (
    <nav aria-label={ta.bookings.tabsLabel} className="flex gap-1 rounded-lg bg-muted p-1">
      {TABS.map(({ to, end, label }) => (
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
          {label}
        </NavLink>
      ))}
    </nav>
  );
}
