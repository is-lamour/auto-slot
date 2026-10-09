import type { AdminMe, BranchRef, UserRole } from "@/types";

/** Что видит и может каждая роль (зеркалит матрицу прав backend: SYSTEM_CONTEXT.md, раздел RBAC). */
export type AdminSection = "bookings" | "services" | "bays" | "schedule" | "settings" | "team";

const ACCESS: Record<UserRole, readonly AdminSection[]> = {
  OWNER: ["bookings", "services", "bays", "schedule", "settings", "team"],
  MANAGER: ["bookings", "services", "bays", "schedule"],
  MASTER: ["bookings"],
};

export const canAccess = (role: UserRole, section: AdminSection) => ACCESS[role].includes(section);

export interface AdminSession {
  role: UserRole;
  /** null — вход через Telegram: сотрудника в БД нет, права владельца своего СТО */
  userId: string | null;
  company: { id: string; name: string } | null;
  branches: BranchRef[];
}

/** Ответ /me без новых полей (старый backend, тестовые заглушки) читается как владелец одного СТО. */
export function sessionFromMe(me: AdminMe): AdminSession {
  return {
    role: me.role ?? "OWNER",
    userId: me.user?.id ?? null,
    company: me.company ?? null,
    branches: me.branches?.length ? me.branches : [{ id: me.id, name: me.name, slug: me.slug }],
  };
}
