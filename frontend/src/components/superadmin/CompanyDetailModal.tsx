import { Plus, UserPlus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  createResetInvite,
  getCompanyDetail,
  getInviteLink,
  reissueInvite,
  revokeInvite,
  setUserActive,
  updateOrganization,
} from "@/api/superadmin";
import { Modal } from "@/components/admin/Modal";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { inputClass } from "@/components/ui/Field";
import { ta } from "@/lib/adminStrings";
import { formatPhoneDisplay } from "@/lib/format";
import type { SuperadminCompany, SuperadminCompanyDetail, SuperadminOrgListItem } from "@/types";
import { InviteLinkModal } from "./InviteLinkModal";
import { CopyButton, describeError } from "./shared";

interface Props {
  company: SuperadminCompany;
  /** Все СТО: из них выбираются одиночные для привязки к сети */
  orgs: SuperadminOrgListItem[];
  onClose: () => void;
  /** Что-то изменилось (привязка СТО, пользователи): страница перечитывает свои списки */
  onChanged: () => void;
  onInviteOwner: () => void;
  onCreateBranch: () => void;
}

/** Сеть целиком: витрина, филиалы, сотрудники и приглашения. Здесь суперадмин управляет составом сети. */
export function CompanyDetailModal({ company, orgs, onClose, onChanged, onInviteOwner, onCreateBranch }: Props) {
  const [detail, setDetail] = useState<SuperadminCompanyDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attachId, setAttachId] = useState("");
  const [link, setLink] = useState<{ title: string; url: string; expiresAt: string; note?: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setDetail(await getCompanyDetail(company.id));
      setError(null);
    } catch (err) {
      setError(describeError(err));
    }
  }, [company.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await load();
      onChanged();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  const standalone = orgs.filter((o) => !o.company_id);

  return (
    <Modal title={`Сеть: ${company.name}`} onClose={onClose}>
      <div className="space-y-6">
        {error && <Alert>{error}</Alert>}
        {!detail && !error && <p className="text-sm text-muted-foreground">Загружаем…</p>}

        {detail && (
          <>
            <section className="space-y-1.5">
              <h3 className="text-sm font-medium">Витрина сети</h3>
              {detail.booking_url ? (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <code className="min-w-0 flex-1 break-all rounded-lg bg-muted px-3 py-2 text-sm">{detail.booking_url}</code>
                  <CopyButton text={detail.booking_url} />
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Адрес витрины не задан: у филиалов только прямые ссылки.</p>
              )}
            </section>

            <section className="space-y-2" aria-label="Филиалы сети">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium">Филиалы ({detail.branches.length})</h3>
                <Button size="md" variant="outline" onClick={onCreateBranch}>
                  <Plus className="size-4" aria-hidden />
                  Новое СТО в сети
                </Button>
              </div>
              {detail.branches.length === 0 ? (
                <p className="text-sm text-muted-foreground">В сети пока нет филиалов.</p>
              ) : (
                <ul className="space-y-1.5">
                  {detail.branches.map((b) => (
                    <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
                      <span className="min-w-0 text-sm">
                        <b>{b.name}</b> <code className="text-muted-foreground">/b/{b.slug}</code>
                        {!b.is_active && <span className="ml-2 text-danger">отключено</span>}
                      </span>
                      <Button
                        size="md"
                        variant="ghost"
                        disabled={busy}
                        aria-label={`Убрать из сети: ${b.name}`}
                        onClick={() => void run(() => updateOrganization(b.id, { company_id: null }))}
                      >
                        Убрать из сети
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              {standalone.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Одиночное СТО для привязки"
                    className={`${inputClass()} !h-11 flex-1`}
                    value={attachId}
                    onChange={(e) => setAttachId(e.target.value)}
                  >
                    <option value="">Привязать существующее СТО…</option>
                    {standalone.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name} ({o.slug})
                      </option>
                    ))}
                  </select>
                  <Button
                    size="md"
                    variant="outline"
                    disabled={busy || !attachId}
                    onClick={() =>
                      void run(async () => {
                        await updateOrganization(attachId, { company_id: company.id });
                        setAttachId("");
                      })
                    }
                  >
                    Привязать
                  </Button>
                </div>
              )}
            </section>

            <section className="space-y-2" aria-label="Сотрудники сети">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium">Сотрудники ({detail.users.length})</h3>
                <Button size="md" onClick={onInviteOwner}>
                  <UserPlus className="size-4" aria-hidden />
                  Пригласить владельца
                </Button>
              </div>
              {detail.users.length === 0 ? (
                <p className="text-sm text-muted-foreground">Пока никто не зарегистрирован.</p>
              ) : (
                <ul className="space-y-1.5">
                  {detail.users.map((u) => (
                    <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
                      <span className="min-w-0 text-sm">
                        <b>{u.full_name}</b> · {ta.roles[u.role]} · {u.organization_name ?? "вся сеть"} ·{" "}
                        {formatPhoneDisplay(u.phone)}
                        {!u.is_active && <span className="ml-2 text-danger">отключён</span>}
                      </span>
                      <span className="flex gap-1">
                        {u.is_active && (
                          <Button
                            size="md"
                            variant="ghost"
                            disabled={busy}
                            aria-label={`Вернуть доступ: ${u.full_name}`}
                            onClick={() =>
                              void run(async () => {
                                const res = await createResetInvite(u.id);
                                setLink({
                                  title: `Вернуть доступ: ${u.full_name}`,
                                  url: res.invite_url,
                                  expiresAt: res.expires_at,
                                  note: "По ссылке сотрудник задаст новый пароль; имя, номер и права останутся прежними.",
                                });
                              })
                            }
                          >
                            Вернуть доступ
                          </Button>
                        )}
                        <Button
                          size="md"
                          variant="ghost"
                          disabled={busy}
                          aria-label={`${u.is_active ? "Отключить" : "Включить"}: ${u.full_name}`}
                          onClick={() => void run(() => setUserActive(u.id, !u.is_active))}
                        >
                          {u.is_active ? "Отключить" : "Включить"}
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {detail.invites.length > 0 && (
              <section className="space-y-2" aria-label="Ожидают регистрации">
                <h3 className="text-sm font-medium">Ожидают регистрации ({detail.invites.length})</h3>
                <ul className="space-y-1.5">
                  {detail.invites.map((i) => (
                    <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-border px-3 py-2">
                      <span className="min-w-0 text-sm">
                        {ta.roles[i.role]} · {i.organization_name ?? "вся сеть"}
                        {i.phone && ` · ${formatPhoneDisplay(i.phone)}`}
                      </span>
                      <span className="flex gap-1">
                        <Button
                          size="md"
                          variant="ghost"
                          disabled={busy}
                          aria-label={`Показать ссылку: ${ta.roles[i.role]}${i.organization_name ? ` · ${i.organization_name}` : ""}`}
                          onClick={() =>
                            void run(async () => {
                              const res = await getInviteLink(i.id);
                              setLink({ title: "Ссылка приглашения", url: res.invite_url, expiresAt: res.expires_at });
                            })
                          }
                        >
                          Ссылка
                        </Button>
                        <Button
                          size="md"
                          variant="ghost"
                          disabled={busy}
                          aria-label={`Перевыпустить приглашение: ${ta.roles[i.role]}${i.organization_name ? ` · ${i.organization_name}` : ""}`}
                          onClick={() =>
                            void run(async () => {
                              const res = await reissueInvite(i.id);
                              setLink({
                                title: "Новое приглашение",
                                url: res.invite_url,
                                expiresAt: res.expires_at,
                                note: "Прежняя ссылка отозвана.",
                              });
                            })
                          }
                        >
                          Перевыпустить
                        </Button>
                        <Button size="md" variant="ghost" disabled={busy} onClick={() => void run(() => revokeInvite(i.id))}>
                          Отозвать
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
      {link && (
        <InviteLinkModal title={link.title} url={link.url} expiresAt={link.expiresAt} note={link.note} onClose={() => setLink(null)} />
      )}
    </Modal>
  );
}
