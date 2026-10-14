import { Eye, LifeBuoy, LogOut, UserRound } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Link, Navigate, Outlet } from "react-router-dom";
import { getMe } from "@/api/admin";
import { ApiError } from "@/api/client";
import { AdminNav } from "@/components/admin/AdminNav";
import { BranchSwitcher } from "@/components/admin/BranchSwitcher";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ColorSchemeSwitcher } from "@/components/ui/ColorSchemeSwitcher";
import { LanguageSwitcher } from "@/components/ui/LanguageSwitcher";
import { Skeleton } from "@/components/ui/Skeleton";
import { sessionFromMe, type AdminSession } from "@/lib/adminAccess";
import { clearToken, getBranch, getToken, setBranch, subscribeToken } from "@/lib/adminSession";
import { useTa } from "@/lib/useTa";
import type { AdminMe, AdminOrganization } from "@/types";

interface Ctx {
  me: AdminMe;
  session: AdminSession;
  /** Перечитать профиль (например, после привязки Telegram) */
  reload: () => void;
}

const AdminContext = createContext<Ctx | null>(null);

/** Активный филиал (СТО) текущего сотрудника. Доступно только внутри AdminLayout — после успешной проверки сессии. */
export function useAdminOrg(): AdminOrganization {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error("useAdminOrg вне AdminLayout");
  return ctx.me;
}

/** Кто вошёл: роль, права, сеть и доступные филиалы. */
export function useAdminSession(): AdminSession {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error("useAdminSession вне AdminLayout");
  return ctx.session;
}

/** Перечитать /me: профиль, права и список филиалов. */
export function useAdminReload(): () => void {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error("useAdminReload вне AdminLayout");
  return ctx.reload;
}

/** То же, но вне кабинета возвращает null (компонент можно показывать и без AdminLayout): тогда ограничений нет. */
export function useAdminSessionOptional(): AdminSession | null {
  return useContext(AdminContext)?.session ?? null;
}

type Profile = { status: "loading" } | { status: "ready"; me: AdminMe } | { status: "error"; error: ApiError };

export default function AdminLayout() {
  const ta = useTa();
  const token = useSyncExternalStore(subscribeToken, getToken, () => null);
  const branch = useSyncExternalStore(subscribeToken, getBranch, () => null);
  const hadToken = useRef(false);
  const [profile, setProfile] = useState<Profile>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  // Пока грузится новый филиал, шапка (с переключателем) не должна мигать: держим последний известный профиль
  const lastReady = useRef<AdminMe | null>(null);

  if (token) hadToken.current = true;
  if (!token) lastReady.current = null;

  useEffect(() => {
    if (!token) return;
    let alive = true;
    setProfile({ status: "loading" });
    getMe()
      .then((me) => {
        lastReady.current = me;
        if (alive) setProfile({ status: "ready", me });
      })
      .catch((error: ApiError) => alive && setProfile({ status: "error", error }));
    return () => {
      alive = false;
    };
  }, [token, branch, attempt]);

  const ready = profile.status === "ready" ? profile.me : null;
  const shown = ready ?? lastReady.current;
  const ctx = useMemo<Ctx | null>(
    () => (ready ? { me: ready, session: sessionFromMe(ready), reload: () => setAttempt((n) => n + 1) } : null),
    [ready],
  );
  const headerSession = shown ? sessionFromMe(shown) : null;

  // Нет токена: не входили, вышли или API ответил 401 (запрос сбросил сессию)
  if (!token) return <Navigate to="/admin/login" replace state={{ expired: hadToken.current }} />;

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-border bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-3 px-4">
          {shown && headerSession && headerSession.branches.length > 1 ? (
            <BranchSwitcher branches={headerSession.branches} activeId={shown.id} onChange={setBranch} />
          ) : (
            <p className="truncate font-semibold">{shown ? shown.name : "AutoSlot"}</p>
          )}
          <div className="flex shrink-0 items-center gap-1">
            <LanguageSwitcher variant="compact" className="size-9 text-xs" />
            <ColorSchemeSwitcher className="size-9" />
            {headerSession?.userId && (
              <Link
                to="/admin/profile"
                aria-label={ta.profile.link}
                className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <UserRound className="size-4" aria-hidden />
                <span className="hidden sm:inline">{ta.profile.link}</span>
              </Link>
            )}
            <button
              type="button"
              onClick={clearToken}
              className="flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <LogOut className="size-4" aria-hidden />
              {ta.logout}
            </button>
          </div>
        </div>
        {headerSession?.demo ? (
          <div role="status" className="border-t border-border bg-brand/15 px-4 py-2 text-sm">
            <p className="mx-auto flex max-w-3xl items-center gap-2">
              <Eye className="size-4 shrink-0" aria-hidden />
              <span>{ta.demo.banner}</span>
            </p>
          </div>
        ) : (
          headerSession?.impersonated && (
            <div role="status" className="border-t border-border bg-brand/15 px-4 py-2 text-sm">
              <p className="mx-auto flex max-w-3xl items-center gap-2">
                <LifeBuoy className="size-4 shrink-0" aria-hidden />
                <span>{ta.support.banner(headerSession.userName)}</span>
              </p>
            </div>
          )
        )}
        <AdminNav session={headerSession} />
      </header>

      <main className="mx-auto max-w-3xl px-4 pb-28 pt-4">
        {profile.status === "loading" && (
          <div aria-busy="true" className="space-y-3">
            <Skeleton className="h-12" />
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
          </div>
        )}
        {profile.status === "error" && profile.error.status !== 401 && profile.error.code !== "forbidden_branch" && (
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
        {ctx && (
          <AdminContext.Provider value={ctx}>
            <Outlet />
          </AdminContext.Provider>
        )}
      </main>
    </div>
  );
}
