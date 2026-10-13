import type { AdminMe, BranchRef, PermissionCode, UserRole } from "@/types";

/** Права и пресеты зеркалят backend/app/core/permissions.py. Источник истины — сервер: здесь только то,
    что скрывает ненужные кнопки и разделы; запрещённое действие сервер всё равно отклонит (403). */
export const ALL_PERMISSIONS: readonly PermissionCode[] = [
  "bookings:read",
  "bookings:write",
  "bookings:cancel",
  "clients:view_phone",
  "services:manage",
  "bays:manage",
  "schedule:manage",
  "team:manage",
];

export const PRESET_MANAGER: readonly PermissionCode[] = [
  "bookings:read",
  "bookings:write",
  "bookings:cancel",
  "clients:view_phone",
  "services:manage",
  "bays:manage",
  "schedule:manage",
];
export const PRESET_MASTER: readonly PermissionCode[] = ["bookings:read", "bookings:write"];

/** Права по умолчанию для роли: так читается старый ответ /me без поля permissions. */
const LEGACY_BY_ROLE: Record<UserRole, readonly PermissionCode[]> = {
  OWNER: ALL_PERMISSIONS,
  MANAGER: PRESET_MANAGER,
  MASTER: ["bookings:read", "bookings:write", "bookings:cancel", "clients:view_phone"],
};

/** Роль-метка для приглашения: пресет «мастер» — MASTER, всё, что управляет настройками, — MANAGER. */
export const roleForPermissions = (permissions: readonly PermissionCode[]): Exclude<UserRole, "OWNER"> =>
  permissions.some((p) => p === "services:manage" || p === "bays:manage" || p === "schedule:manage" || p === "team:manage")
    ? "MANAGER"
    : "MASTER";

export type AdminSection = "bookings" | "services" | "bays" | "schedule" | "settings" | "team";

const SECTION_PERMISSION: Record<Exclude<AdminSection, "settings">, PermissionCode> = {
  bookings: "bookings:read",
  services: "services:manage",
  bays: "bays:manage",
  schedule: "schedule:manage",
  team: "team:manage",
};

export interface AdminSession {
  role: UserRole;
  permissions: readonly PermissionCode[];
  /** null — вход через Telegram старой схемы: сотрудника в БД нет, права владельца своего СТО */
  userId: string | null;
  userName: string | null;
  userPhone: string | null;
  title: string | null;
  company: { id: string; name: string } | null;
  branches: BranchRef[];
  telegramLinked: boolean;
  /** Сессия поддержки (вход суперадмина) */
  impersonated: boolean;
  /** Публичная демо-сессия с лендинга */
  demo: boolean;
}

export const hasPermission = (s: Pick<AdminSession, "permissions">, p: PermissionCode) => s.permissions.includes(p);

/** Раздел виден, если есть его право; «Настройки» СТО — только у владельца. */
export const canAccess = (s: Pick<AdminSession, "role" | "permissions">, section: AdminSection) =>
  section === "settings" ? s.role === "OWNER" : s.permissions.includes(SECTION_PERMISSION[section]);

/** Ответ /me без новых полей (старый backend, тестовые заглушки) читается как владелец одного СТО. */
export function sessionFromMe(me: AdminMe): AdminSession {
  const role = me.role ?? "OWNER";
  return {
    role,
    permissions: role === "OWNER" ? ALL_PERMISSIONS : (me.permissions ?? LEGACY_BY_ROLE[role]),
    userId: me.user?.id ?? null,
    userName: me.user?.full_name ?? null,
    userPhone: me.user?.phone ?? null,
    title: me.user?.title ?? null,
    company: me.company ?? null,
    branches: me.branches?.length ? me.branches : [{ id: me.id, name: me.name, slug: me.slug }],
    telegramLinked: me.telegram_linked ?? false,
    impersonated: me.impersonated ?? false,
    demo: me.demo ?? false,
  };
}
