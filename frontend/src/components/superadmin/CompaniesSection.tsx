import { Link2, LogIn, Network, Pencil, Plus, RefreshCw, Trash2, UserPlus } from "lucide-react";
import { useState } from "react";
import { createResetPasswordLink, getInviteLink, loginAsOwner, reissueInvite } from "@/api/superadmin";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { formatPhoneDisplay } from "@/lib/format";
import type { SuperadminCompany, SuperadminOrgListItem } from "@/types";
import { ActionMenu } from "./ActionMenu";
import { CompanyDetailModal } from "./CompanyDetailModal";
import { CompanyFormModal } from "./CompanyFormModal";
import { DeleteCompanyModal } from "./DeleteCompanyModal";
import { InviteLinkModal } from "./InviteLinkModal";
import { OwnerInviteModal } from "./OwnerInviteModal";
import { describeError } from "./shared";

type Modal =
  | { kind: "create" }
  | { kind: "edit"; company: SuperadminCompany }
  | { kind: "detail"; company: SuperadminCompany }
  | { kind: "invite"; company: SuperadminCompany }
  | { kind: "delete"; company: SuperadminCompany };

interface Props {
  companies: SuperadminCompany[];
  orgs: SuperadminOrgListItem[];
  /** Перечитать сети и СТО после изменения */
  onChanged: () => void;
  /** Открыть окно создания СТО сразу внутри сети */
  onCreateBranch: (companyId: string) => void;
}

/** Вкладка «Сети»: список сетей и всё, что с ними делает суперадмин. */
export function CompaniesSection({ companies, orgs, onChanged, onCreateBranch }: Props) {
  const [modal, setModal] = useState<Modal | null>(null);
  const [link, setLink] = useState<{ title: string; url: string; expiresAt: string; note?: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = () => setModal(null);
  const toast = useToast();

  async function act(key: string, action: () => Promise<void>) {
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  /** Вход в кабинет владельца сети (режим поддержки). Вкладку открываем сразу по клику: после await браузер
      счёл бы её всплывающей рекламой. Сессия живёт только в этой вкладке и обычный вход браузера не трогает. */
  function enterAsOwner(c: SuperadminCompany) {
    const tab = window.open("", "_blank");
    if (tab) {
      tab.opener = null;
      tab.document.title = c.name;
      tab.document.body.textContent = "Готовим вход…";
    }
    void act(`enter:${c.id}`, async () => {
      try {
        const res = await loginAsOwner(c.id);
        if (tab) tab.location.href = res.login_url;
        else
          setLink({
            title: `Вход в кабинет: ${c.name}`,
            url: res.login_url,
            expiresAt: new Date(Date.now() + res.expires_in_minutes * 60_000).toISOString(),
            note: "Браузер не разрешил открыть вкладку. Откройте ссылку вручную.",
          });
      } catch (err) {
        tab?.close();
        throw err;
      }
    });
  }

  const showInviteLink = (c: SuperadminCompany, inviteId: string) =>
    act(`link:${c.id}`, async () => {
      const res = await getInviteLink(inviteId);
      setLink({ title: `Приглашение владельца: ${c.name}`, url: res.invite_url, expiresAt: res.expires_at });
    });

  const reissue = (c: SuperadminCompany, inviteId: string) =>
    act(`reissue:${c.id}`, async () => {
      const res = await reissueInvite(inviteId);
      setLink({
        title: `Новое приглашение: ${c.name}`,
        url: res.invite_url,
        expiresAt: res.expires_at,
        note: "Прежняя ссылка отозвана.",
      });
      toast.success("Приглашение перевыпущено");
      onChanged();
    });

  const resetAccess = (c: SuperadminCompany, userId: string) =>
    act(`reset:${c.id}`, async () => {
      const res = await createResetPasswordLink(userId);
      setLink({
        title: `Вернуть доступ: ${c.name}`,
        url: res.reset_url,
        expiresAt: res.expires_at,
        note: "По ссылке владелец задаст новый пароль; имя, номер и права останутся прежними.",
      });
      toast.success("Ссылка для возврата доступа создана");
      onChanged();
    });

  return (
    <section className="space-y-3" aria-label="Сети СТО">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Всего сетей: <b className="text-foreground">{companies.length}</b>
        </p>
        <Button size="md" onClick={() => setModal({ kind: "create" })}>
          <Plus className="size-4" aria-hidden />
          Новая сеть
        </Button>
      </div>

      {error && <Alert>{error}</Alert>}

      {companies.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-8 text-center text-muted-foreground">
          Сетей пока нет. Нажмите «Новая сеть», затем привяжите к ней СТО и пригласите владельца.
        </div>
      ) : (
        <ul className="space-y-2">
          {companies.map((c) => (
            <li
              key={c.id}
              className="flex flex-col gap-3 rounded-lg border border-border bg-surface px-4 py-3 md:flex-row md:items-center md:justify-between"
            >
              <div className="min-w-0">
                <p className="truncate font-semibold">{c.name}</p>
                <p className="text-sm text-muted-foreground">
                  {c.slug ? <code>/b/{c.slug}</code> : "без витрины"} · филиалов: {c.branches_count}
                </p>
                <OwnerLine company={c} />
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  size="md"
                  className="flex-1 whitespace-nowrap px-3 md:flex-none md:px-4"
                  aria-label={`Открыть сеть: ${c.name}`}
                  onClick={() => setModal({ kind: "detail", company: c })}
                >
                  <Network className="size-4" aria-hidden />
                  Открыть
                </Button>
                {c.owner?.state === "active" && c.owner.user_id && (
                  <Button
                    size="md"
                    variant="outline"
                    className="flex-1 whitespace-nowrap px-3 md:flex-none md:px-4"
                    aria-label={`Войти в панель: ${c.name}`}
                    loading={busy === `enter:${c.id}`}
                    disabled={c.branches_count === 0}
                    title={c.branches_count === 0 ? "В сети нет филиалов" : undefined}
                    onClick={() => enterAsOwner(c)}
                  >
                    <LogIn className="size-4" aria-hidden />
                    {busy === `enter:${c.id}` ? "Открываем…" : "Войти в панель"}
                  </Button>
                )}
                {c.owner?.state === "pending" && c.owner.invite_id && (
                  <Button
                    size="md"
                    variant="outline"
                    className="flex-1 whitespace-nowrap px-3 md:flex-none md:px-4"
                    aria-label={`Скопировать ссылку приглашения: ${c.name}`}
                    loading={busy === `link:${c.id}`}
                    onClick={() => void showInviteLink(c, c.owner!.invite_id!)}
                  >
                    <Link2 className="size-4" aria-hidden />
                    Скопировать ссылку
                  </Button>
                )}
                <ActionMenu
                  label={`Действия: ${c.name}`}
                  busy={busy === `reset:${c.id}` || busy === `reissue:${c.id}`}
                  items={[
                    ...(c.owner?.state === "active" && c.owner.user_id
                      ? [
                          {
                            label: "Перевыпустить доступ",
                            ariaLabel: `Перевыпустить доступ: ${c.name}`,
                            icon: <RefreshCw />,
                            onSelect: () => void resetAccess(c, c.owner!.user_id!),
                          },
                        ]
                      : []),
                    ...(c.owner?.state === "pending" && c.owner.invite_id
                      ? [
                          {
                            label: "Перевыпустить приглашение",
                            ariaLabel: `Перевыпустить приглашение: ${c.name}`,
                            icon: <RefreshCw />,
                            onSelect: () => void reissue(c, c.owner!.invite_id!),
                          },
                        ]
                      : []),
                    {
                      label: "Пригласить владельца",
                      ariaLabel: `Пригласить владельца: ${c.name}`,
                      icon: <UserPlus />,
                      onSelect: () => setModal({ kind: "invite", company: c }),
                    },
                    {
                      label: "Редактировать",
                      ariaLabel: `Редактировать сеть: ${c.name}`,
                      icon: <Pencil />,
                      onSelect: () => setModal({ kind: "edit", company: c }),
                    },
                    {
                      label: "Удалить сеть…",
                      ariaLabel: `Удалить сеть: ${c.name}`,
                      icon: <Trash2 />,
                      danger: true,
                      disabled: c.branches_count > 0,
                      hint: c.branches_count > 0 ? "Сначала отвяжите или удалите филиалы" : undefined,
                      onSelect: () => setModal({ kind: "delete", company: c }),
                    },
                  ]}
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      {link && (
        <InviteLinkModal title={link.title} url={link.url} expiresAt={link.expiresAt} note={link.note} onClose={() => setLink(null)} />
      )}
      {modal?.kind === "create" && (
        <CompanyFormModal
          onClose={close}
          onSaved={(company) => {
            toast.success(`Сеть «${company.name}» создана`);
            onChanged();
            setModal({ kind: "detail", company });
          }}
        />
      )}
      {modal?.kind === "edit" && (
        <CompanyFormModal
          company={modal.company}
          onClose={close}
          onSaved={(company) => {
            toast.success(`Сеть «${company.name}» сохранена`);
            onChanged();
            close();
          }}
          onRequestDelete={() => setModal({ kind: "delete", company: modal.company })}
        />
      )}
      {modal?.kind === "detail" && (
        <CompanyDetailModal
          company={modal.company}
          orgs={orgs}
          onClose={close}
          onChanged={onChanged}
          onInviteOwner={() => setModal({ kind: "invite", company: modal.company })}
          onRequestDelete={() => setModal({ kind: "delete", company: modal.company })}
          onCreateBranch={() => {
            close();
            onCreateBranch(modal.company.id);
          }}
        />
      )}
      {modal?.kind === "delete" && (
        <DeleteCompanyModal
          company={modal.company}
          onClose={close}
          onDeleted={() => {
            toast.success(`Сеть «${modal.company.name}» удалена`);
            onChanged();
            close();
          }}
        />
      )}
      {modal?.kind === "invite" && (
        <OwnerInviteModal
          target={{
            companyId: modal.company.id,
            companyName: modal.company.name,
            branches: orgs.filter((o) => o.company_id === modal.company.id).map((o) => ({ id: o.id, name: o.name })),
          }}
          onClose={close}
          onCreated={onChanged}
        />
      )}
    </section>
  );
}

/** Статус владельца сети: активен / ждёт активации / отключён / не назначен. */
function OwnerLine({ company }: { company: SuperadminCompany }) {
  const owner = company.owner;
  if (!owner || owner.state === "none") return <p className="text-sm text-muted-foreground">Владельца нет</p>;
  if (owner.state === "pending") return <p className="text-sm font-medium">Инвайт ожидает активации</p>;
  const who = `${owner.name ?? ""}${owner.phone ? ` (${formatPhoneDisplay(owner.phone)})` : ""}`;
  if (owner.state === "disabled") return <p className="text-sm text-danger">Владелец отключён: {who}</p>;
  return <p className="text-sm">Активен: {who}</p>;
}
