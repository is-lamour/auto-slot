import {
  Ban,
  KeyRound,
  Link2,
  LockKeyhole,
  LogIn,
  LogOut,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  Trash2,
  UserCheck,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  createResetPasswordLink,
  createUserLoginLink,
  deleteUser,
  getInviteLink,
  listAccounts,
  reissueInvite,
  revokeInvite,
  revokeUserSessions,
  setUserActive,
  unlinkUserTelegram,
} from "@/api/superadmin";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input, inputClass } from "@/components/ui/Field";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { useTa } from "@/lib/useTa";
import { cn } from "@/lib/cn";
import { formatPhoneDisplay } from "@/lib/format";
import type {
  SuperadminAccountInvite,
  SuperadminAccounts,
  SuperadminAccountsFilter,
  SuperadminAccountUser,
  SuperadminOrgListItem,
  UserRole,
} from "@/types";
import { ActionMenu } from "./ActionMenu";
import { ConfirmDeleteModal } from "./ConfirmDeleteModal";
import { InviteLinkModal } from "./InviteLinkModal";
import { SetPasswordModal } from "./SetPasswordModal";
import { describeError } from "./shared";

const SEARCH_DELAY_MS = 300;

function Badge({ tone, children }: { tone: "danger" | "success" | "muted"; children: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-sm px-2 py-0.5 text-xs font-medium",
        tone === "danger" && "bg-danger/15 text-danger",
        tone === "success" && "bg-success/15 text-success",
        tone === "muted" && "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

const where = (row: { organization_name?: string | null; company_name?: string | null }) =>
  [row.organization_name ?? "Вся сеть", row.company_name && `сеть «${row.company_name}»`].filter(Boolean).join(" · ");

/** Вкладка «Пользователи и доступы»: все аккаунты платформы и приглашения, сброс пароля, отзыв сессий,
    отключение, удаление и сброс привязки Telegram. Фильтрует сервер; поиск уходит с небольшой задержкой. */
export function UsersSection({ orgs }: { orgs: SuperadminOrgListItem[] }) {
  const ta = useTa();
  const toast = useToast();
  const [data, setData] = useState<SuperadminAccounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [role, setRole] = useState<UserRole | "">("");
  const [orgId, setOrgId] = useState("");
  const [activity, setActivity] = useState<"" | "true" | "false">("");
  const [busy, setBusy] = useState<string | null>(null);
  const [link, setLink] = useState<{ title: string; url: string; expiresAt: string; note?: string } | null>(null);
  const [removing, setRemoving] = useState<SuperadminAccountUser | null>(null);
  const [settingPassword, setSettingPassword] = useState<SuperadminAccountUser | null>(null);
  // Ответ на устаревший фильтр не должен затереть свежий
  const requestId = useRef(0);

  useEffect(() => {
    const id = setTimeout(() => setSearch(query.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(id);
  }, [query]);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    const filter: SuperadminAccountsFilter = {
      ...(role ? { role } : {}),
      ...(orgId ? { organization_id: orgId } : {}),
      ...(activity ? { is_active: activity === "true" } : {}),
      ...(search ? { q: search } : {}),
    };
    try {
      const res = await listAccounts(filter);
      if (id === requestId.current) setData(res);
    } catch (err) {
      if (id === requestId.current) setError(describeError(err));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [role, orgId, activity, search]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(key: string, action: () => Promise<void>, success?: string) {
    setBusy(key);
    setError(null);
    try {
      await action();
      if (success) toast.success(success);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  const resetPassword = (u: SuperadminAccountUser) =>
    act(
      u.id,
      async () => {
        const res = await createResetPasswordLink(u.id);
        setLink({
          title: `Сброс пароля: ${u.full_name}`,
          url: res.reset_url,
          expiresAt: res.expires_at,
          note: "Передайте ссылку пользователю лично. По ней он задаст новый пароль, а все его прежние входы закроются.",
        });
      },
      "Ссылка сброса пароля создана",
    );

  /** «Войти в кабинет»: одноразовая ссылка открывается в новой вкладке, сессия поддержки живёт только в ней. */
  async function enterCabinet(u: SuperadminAccountUser) {
    // Вкладку открываем сразу по клику: после await браузер счёл бы её всплывающей рекламой и заблокировал
    const tab = window.open("", "_blank");
    if (tab) {
      tab.opener = null; // кабинет не получает доступа к суперадминке
      tab.document.title = u.full_name;
      tab.document.body.textContent = "Готовим вход…";
    }
    setBusy(u.id);
    setError(null);
    try {
      const res = await createUserLoginLink(u.id);
      if (tab) {
        tab.location.href = res.login_url;
      } else {
        setLink({
          title: `Вход в кабинет: ${u.full_name}`,
          url: res.login_url,
          expiresAt: new Date(Date.now() + res.expires_in_minutes * 60_000).toISOString(),
          note: "Браузер заблокировал новую вкладку. Откройте ссылку в отдельном окне: сессия поддержки живёт только в нём.",
        });
      }
    } catch (err) {
      tab?.close();
      setError(`${u.full_name}: ${describeError(err)}`);
    } finally {
      setBusy(null);
    }
  }

  const revokeSessions = (u: SuperadminAccountUser) =>
    act(u.id, () => revokeUserSessions(u.id), `${u.full_name}: все сессии закрыты`);

  const toggleActive = (u: SuperadminAccountUser) =>
    act(
      u.id,
      async () => {
        await setUserActive(u.id, !u.is_active);
        await load();
      },
      u.is_active ? `${u.full_name} отключён` : `${u.full_name} включён`,
    );

  const unlinkTelegram = (u: SuperadminAccountUser) =>
    act(
      u.id,
      async () => {
        await unlinkUserTelegram(u.id);
        await load();
      },
      `${u.full_name}: привязка Telegram сброшена`,
    );

  const copyInvite = (i: SuperadminAccountInvite) =>
    act(i.id, async () => {
      const res = await getInviteLink(i.id);
      setLink({ title: `Приглашение: ${i.full_name ?? ta.roles[i.role]}`, url: res.invite_url, expiresAt: res.expires_at });
    });

  const reissue = (i: SuperadminAccountInvite) =>
    act(
      i.id,
      async () => {
        const res = await reissueInvite(i.id);
        setLink({
          title: `Новое приглашение: ${i.full_name ?? ta.roles[i.role]}`,
          url: res.invite_url,
          expiresAt: res.expires_at,
          note: "Прежняя ссылка отозвана.",
        });
        await load();
      },
      "Приглашение перевыпущено",
    );

  const revoke = (i: SuperadminAccountInvite) =>
    act(
      i.id,
      async () => {
        await revokeInvite(i.id);
        await load();
      },
      "Приглашение отозвано",
    );

  const users = data?.users ?? [];
  const invites = data?.invites ?? [];

  return (
    <section className="space-y-4" aria-label="Пользователи и доступы">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            aria-label="Поиск по пользователям"
            placeholder="Имя или телефон"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-11 pl-9"
          />
        </div>
        <select aria-label="Роль" className={inputClass()} value={role} onChange={(e) => setRole(e.target.value as UserRole | "")}>
          <option value="">Все роли</option>
          <option value="OWNER">{ta.roles.OWNER}</option>
          <option value="MANAGER">{ta.roles.MANAGER}</option>
          <option value="MASTER">{ta.roles.MASTER}</option>
        </select>
        <select aria-label="СТО" className={inputClass()} value={orgId} onChange={(e) => setOrgId(e.target.value)}>
          <option value="">Все СТО</option>
          {orgs.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Активность"
          className={inputClass()}
          value={activity}
          onChange={(e) => setActivity(e.target.value as "" | "true" | "false")}
        >
          <option value="">Активные и отключённые</option>
          <option value="true">Только активные</option>
          <option value="false">Только отключённые</option>
        </select>
      </div>

      {error && (
        <Alert
          action={
            <Button size="md" variant="outline" onClick={() => void load()}>
              <RotateCw className="size-4" aria-hidden />
              Повторить
            </Button>
          }
        >
          {error}
        </Alert>
      )}

      {loading && !data ? (
        <div aria-busy="true" aria-label="Загружаем пользователей" className="space-y-2">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Аккаунтов: <b className="text-foreground">{users.length}</b>
            {invites.length > 0 && (
              <>
                {" "}
                · приглашений: <b className="text-foreground">{invites.length}</b>
              </>
            )}
          </p>

          {users.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-8 text-center text-muted-foreground">
              Пользователей по этим условиям нет.
            </div>
          ) : (
            <ul aria-label="Аккаунты" className="space-y-2">
              {users.map((u) => (
                <li
                  key={u.id}
                  className="flex items-start justify-between gap-3 rounded-lg border border-border bg-surface px-4 py-3"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="font-semibold">
                      {u.full_name}
                      <span className="font-normal text-muted-foreground"> · {u.title ?? ta.roles[u.role]}</span>
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {formatPhoneDisplay(u.phone)} · {where(u)}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {u.role === "OWNER" && <Badge tone="muted">{ta.roles.OWNER}</Badge>}
                      {!u.is_active && <Badge tone="danger">Отключён</Badge>}
                      {u.telegram_linked && <Badge tone="success">Telegram привязан</Badge>}
                    </div>
                  </div>
                  <ActionMenu
                    label={`Действия: ${u.full_name}`}
                    busy={busy === u.id}
                    items={[
                      {
                        label: "Войти в кабинет",
                        icon: <LogIn />,
                        disabled: !u.is_active,
                        hint: u.is_active ? "Новая вкладка, режим поддержки на 4 часа" : "Сначала включите пользователя",
                        onSelect: () => void enterCabinet(u),
                      },
                      {
                        label: "Задать пароль…",
                        icon: <LockKeyhole />,
                        hint: "Ввести или сгенерировать пароль; прежние входы закроются",
                        onSelect: () => setSettingPassword(u),
                      },
                      {
                        label: "Ссылка сброса пароля",
                        icon: <KeyRound />,
                        disabled: !u.is_active,
                        hint: u.is_active ? undefined : "Сначала включите пользователя",
                        onSelect: () => void resetPassword(u),
                      },
                      {
                        label: "Разлогинить",
                        icon: <LogOut />,
                        hint: "Закрыть все сессии; пароль остаётся прежним",
                        onSelect: () => void revokeSessions(u),
                      },
                      {
                        label: "Сбросить привязку Telegram",
                        icon: <Send />,
                        disabled: !u.telegram_linked,
                        hint: u.telegram_linked ? "Пользователь привяжет аккаунт заново из профиля" : "Telegram не привязан",
                        onSelect: () => void unlinkTelegram(u),
                      },
                      u.is_active
                        ? { label: "Отключить", icon: <Ban />, onSelect: () => void toggleActive(u) }
                        : { label: "Включить", icon: <UserCheck />, onSelect: () => void toggleActive(u) },
                      { label: "Удалить…", icon: <Trash2 />, danger: true, onSelect: () => setRemoving(u) },
                    ]}
                  />
                </li>
              ))}
            </ul>
          )}

          {invites.length > 0 && (
            <div className="space-y-2">
              <h2 className="text-sm font-medium text-muted-foreground">Приглашения</h2>
              <ul aria-label="Приглашения" className="space-y-2">
                {invites.map((i) => (
                  <li
                    key={i.id}
                    className="flex items-start justify-between gap-3 rounded-lg border border-dashed border-border bg-surface px-4 py-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="font-semibold">
                        {i.full_name ?? "Без имени"}
                        <span className="font-normal text-muted-foreground"> · {i.title ?? ta.roles[i.role]}</span>
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {i.phone ? `${formatPhoneDisplay(i.phone)} · ` : ""}
                        {where(i)}
                      </p>
                      {i.status === "expired" ? (
                        <Badge tone="danger">Срок истёк</Badge>
                      ) : (
                        <Badge tone="muted">Ожидает регистрации</Badge>
                      )}
                    </div>
                    <ActionMenu
                      label={`Действия: приглашение ${i.full_name ?? ta.roles[i.role]}`}
                      busy={busy === i.id}
                      items={[
                        {
                          label: "Скопировать ссылку",
                          icon: <Link2 />,
                          disabled: i.status === "expired",
                          hint: i.status === "expired" ? "Срок истёк: перевыпустите приглашение" : undefined,
                          onSelect: () => void copyInvite(i),
                        },
                        { label: "Перевыпустить", icon: <RefreshCw />, onSelect: () => void reissue(i) },
                        { label: "Отозвать приглашение", icon: <Trash2 />, danger: true, onSelect: () => void revoke(i) },
                      ]}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {link && (
        <InviteLinkModal title={link.title} url={link.url} expiresAt={link.expiresAt} note={link.note} onClose={() => setLink(null)} />
      )}
      {settingPassword && <SetPasswordModal user={settingPassword} onClose={() => setSettingPassword(null)} />}
      {removing && (
        <ConfirmDeleteModal
          title={`Удалить пользователя: ${removing.full_name}`}
          entityName={removing.full_name}
          confirmLabel="Удалить навсегда"
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            await deleteUser(removing.id);
            toast.success(`${removing.full_name} удалён`);
            setRemoving(null);
            await load();
          }}
        >
          <p>
            Аккаунт будет удалён навсегда, номер {formatPhoneDisplay(removing.phone)} освободится. Записи клиентов и
            история СТО остаются.
          </p>
          {removing.role === "OWNER" && (
            <Alert>Это владелец. После удаления у его СТО или сети не останется этого владельца — пригласите нового.</Alert>
          )}
          <p className="text-muted-foreground">Если доступ нужно закрыть временно, используйте «Отключить».</p>
        </ConfirmDeleteModal>
      )}
    </section>
  );
}
