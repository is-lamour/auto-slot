import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { useAdminSession } from "@/pages/admin/AdminLayout";
import { canAccess, type AdminSection } from "@/lib/adminAccess";

/** Раздел только для своих ролей. Остальных возвращает на «Записи»: API и так ответил бы 403. */
export function RequireRole({ section, children }: { section: AdminSection; children: ReactNode }) {
  const { role } = useAdminSession();
  if (!canAccess(role, section)) return <Navigate to="/admin" replace />;
  return <>{children}</>;
}
