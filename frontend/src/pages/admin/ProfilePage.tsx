import { ExternalLink, Send } from "lucide-react";
import { useState } from "react";
import { createTelegramLink, deleteTelegramLink } from "@/api/admin";
import { ApiError } from "@/api/client";
import { PageHeader } from "@/components/admin/ResourceGate";
import { CopyButton } from "@/components/superadmin/shared";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ALL_PERMISSIONS } from "@/lib/adminAccess";
import { useTa } from "@/lib/useTa";
import { formatPhoneDisplay } from "@/lib/format";
import type { TelegramLink } from "@/types";
import { useAdminReload, useAdminSession } from "./AdminLayout";


/** Профиль сотрудника: кто вошёл, что ему разрешено, и привязка Telegram — после неё /login в боте входит в кабинет
    (владелец сети попадает сразу во все филиалы). */
export default function ProfilePage() {
  const ta = useTa();
  const t = ta.profile;
  const session = useAdminSession();
  const reload = useAdminReload();
  const [link, setLink] = useState<TelegramLink | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(`${t.failed}: ${err instanceof ApiError ? err.message : ""}`);
    } finally {
      setBusy(false);
    }
  }

  const granted = ALL_PERMISSIONS.filter((p) => session.permissions.includes(p));

  return (
    <>
      <PageHeader title={t.title} />
      <div className="space-y-6">
        <dl className="space-y-3 rounded-lg border border-border bg-surface p-4">
          <div>
            <dt className="text-sm text-muted-foreground">{t.name}</dt>
            <dd className="font-medium">{session.userName ?? "—"}</dd>
          </div>
          {session.userPhone && (
            <div>
              <dt className="text-sm text-muted-foreground">{t.phone}</dt>
              <dd className="font-medium">{formatPhoneDisplay(session.userPhone)}</dd>
            </div>
          )}
          <div>
            <dt className="text-sm text-muted-foreground">{session.title ? t.position : t.role}</dt>
            <dd className="font-medium">{session.title ?? ta.roles[session.role]}</dd>
          </div>
        </dl>

        <section aria-label={t.permissions} className="space-y-2">
          <h2 className="text-sm font-medium text-muted-foreground">{t.permissions}</h2>
          {granted.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.noPermissions}</p>
          ) : (
            <ul className="space-y-1.5 rounded-lg border border-border bg-surface p-4">
              {granted.map((p) => (
                <li key={p} className="text-[15px]">
                  <span className="font-medium">{ta.team.perm[p].label}</span>
                  <span className="text-sm text-muted-foreground"> — {ta.team.perm[p].hint}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-label={t.telegram} className="space-y-3 rounded-lg border border-border bg-surface p-4">
          <h2 className="flex items-center gap-2 font-medium">
            <Send className="size-4" aria-hidden />
            {t.telegram}
          </h2>
          {session.userId === null ? (
            <p className="text-sm text-muted-foreground">{t.legacy}</p>
          ) : session.impersonated ? (
            <p className="text-sm text-muted-foreground">{t.supportNote}</p>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">{t.telegramHint}</p>
              <p className="font-medium">{session.telegramLinked ? t.telegramLinked : t.telegramNotLinked}</p>
              {error && <Alert>{error}</Alert>}
              {session.telegramLinked ? (
                <Button
                  size="md"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await deleteTelegramLink();
                      setLink(null);
                      reload();
                    })
                  }
                >
                  {t.unlink}
                </Button>
              ) : link ? (
                <div className="space-y-2">
                  <p className="text-sm">{t.linkReady}</p>
                  <code className="block break-all rounded-lg bg-muted px-3 py-2 text-sm">{link.url}</code>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-11 items-center gap-2 rounded-lg bg-brand px-4 text-[15px] font-semibold text-brand-foreground hover:brightness-95"
                    >
                      <ExternalLink className="size-4" aria-hidden />
                      {t.openTelegram}
                    </a>
                    <CopyButton text={link.url} />
                    <Button size="md" variant="ghost" onClick={reload}>
                      {ta.common.retry}
                    </Button>
                  </div>
                  <p className="text-sm text-muted-foreground">{t.linkExpires(link.expires_in_minutes)}</p>
                </div>
              ) : (
                <Button size="md" disabled={busy} onClick={() => void run(async () => setLink(await createTelegramLink()))}>
                  {t.link_btn}
                </Button>
              )}
            </>
          )}
        </section>
      </div>
    </>
  );
}
