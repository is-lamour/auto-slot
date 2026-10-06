import { LogOut } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Navigate, Outlet } from "react-router-dom";
import { getMe } from "@/api/admin";
import { ApiError } from "@/api/client";
import { AdminNav } from "@/components/admin/AdminNav";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { clearToken, getToken, subscribeToken } from "@/lib/adminSession";
import { ta } from "@/lib/adminStrings";
import type { AdminOrganization } from "@/types";

const AdminContext = createContext<AdminOrganization | null>(null);

/** СТО текущего мастера. Доступно только внутри AdminLayout — после успешной проверки сессии. */
export function useAdminOrg(): AdminOrganization {
  const org = useContext(AdminContext);
  if (!org) throw new Error("useAdminOrg вне AdminLayout");
  return org;
}

type Profile = { status: "loading" } | { status: "ready"; org: AdminOrganization } | { status: "error"; error: ApiError };

export default function AdminLayout() {
  const token = useSyncExternalStore(subscribeToken, getToken, () => null);
  const hadToken = useRef(false);
  const [profile, setProfile] = useState<Profile>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  if (token) hadToken.current = true;

  useEffect(() => {
    if (!token) return;
    let alive = true;
    setProfile({ status: "loading" });
    getMe()
      .then((org) => alive && setProfile({ status: "ready", org }))
      .catch((error: ApiError) => alive && setProfile({ status: "error", error }));
    return () => {
      alive = false;
    };
  }, [token, attempt]);

  // Нет токена: не входили, вышли или API ответил 401 (запрос сбросил сессию)
  if (!token) return <Navigate to="/admin/login" replace state={{ expired: hadToken.current }} />;

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-border bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-3 px-4">
          <p className="truncate font-semibold">{profile.status === "ready" ? profile.org.name : "AutoSlot"}</p>
          <button
            type="button"
            onClick={clearToken}
            className="flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <LogOut className="size-4" aria-hidden />
            {ta.logout}
          </button>
        </div>
        <AdminNav />
      </header>

      <main className="mx-auto max-w-3xl px-4 pb-28 pt-4">
        {profile.status === "loading" && (
          <div aria-busy="true" className="space-y-3">
            <Skeleton className="h-12" />
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
          </div>
        )}
        {profile.status === "error" && profile.error.status !== 401 && (
          <Alert
            action={
              <Button size="md" variant="outline" onClick={reload}>
                {ta.layout.retry}
              </Button>
            }
          >
            {ta.layout.loadFailed}: {profile.error.message}
          </Alert>
        )}
        {profile.status === "ready" && (
          <AdminContext.Provider value={profile.org}>
            <Outlet />
          </AdminContext.Provider>
        )}
      </main>
    </div>
  );
}
