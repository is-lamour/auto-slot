import { CalendarClock, CalendarDays, Settings, Users, Warehouse, Wrench } from "lucide-react";
import { NavLink, useLocation } from "react-router-dom";
import { canAccess, type AdminSection, type AdminSession } from "@/lib/adminAccess";
import { ta } from "@/lib/adminStrings";
import { cn } from "@/lib/cn";

const ITEMS: { to: string; end: boolean; section: AdminSection; label: string; Icon: typeof Users }[] = [
  { to: "/admin", end: true, section: "bookings", label: ta.nav.bookings, Icon: CalendarDays },
  { to: "/admin/services", end: false, section: "services", label: ta.nav.services, Icon: Wrench },
  { to: "/admin/bays", end: false, section: "bays", label: ta.nav.bays, Icon: Warehouse },
  { to: "/admin/schedule", end: false, section: "schedule", label: ta.nav.schedule, Icon: CalendarClock },
  { to: "/admin/team", end: false, section: "team", label: ta.nav.team, Icon: Users },
  { to: "/admin/settings", end: false, section: "settings", label: ta.nav.settings, Icon: Settings },
];

/** Горизонтальная лента разделов: на телефоне прокручивается, на ноутбуке помещается целиком.
    Пункты зависят от прав сотрудника; пока они неизвестны (профиль грузится), показываем разделы без «Команды». */
export function AdminNav({ session }: { session?: Pick<AdminSession, "role" | "permissions"> | null }) {
  // «История» — вкладка внутри раздела «Записи», поэтому пункт «Записи» остаётся подсвеченным
  const inHistory = useLocation().pathname.startsWith("/admin/history");
  const items = ITEMS.filter((i) => (session ? canAccess(session, i.section) : i.section !== "team"));
  return (
    <nav aria-label={ta.nav.label} className="border-t border-border">
      <ul className="mx-auto flex max-w-3xl gap-1 overflow-x-auto px-3 py-1.5 [scrollbar-width:none]">
        {items.map(({ to, end, label, Icon }) => (
          <li key={to} className="shrink-0">
            <NavLink
              to={to}
              end={end}
              className={({ isActive }) =>
                cn(
                  "flex h-10 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors",
                  isActive || (to === "/admin" && inHistory) ? "bg-brand text-brand-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )
              }
            >
              <Icon className="size-4" aria-hidden />
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
