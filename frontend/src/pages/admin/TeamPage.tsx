import { Copy, KeyRound, RefreshCw, Trash2, UserPlus } from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  createTeamInvite,
  createTeamResetLink,
  deleteTeamUser,
  getTeam,
  getTeamInviteLink,
  reissueTeamInvite,
  revokeTeamInvite,
  updateTeamUser,
} from "@/api/admin";
import { ApiError } from "@/api/client";
import { Modal } from "@/components/admin/Modal";
import { PermissionPicker } from "@/components/admin/PermissionPicker";
import { PageHeader, ResourceGate } from "@/components/admin/ResourceGate";
import { ActionMenu } from "@/components/superadmin/ActionMenu";
import { InviteLinkModal } from "@/components/superadmin/InviteLinkModal";
import { CopyButton } from "@/components/superadmin/shared";
import { copyText } from "@/lib/tickets";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input, inputClass } from "@/components/ui/Field";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { PRESET_MASTER, roleForPermissions } from "@/lib/adminAccess";
import { useToast } from "@/components/ui/Toast";
import { describeError } from "@/lib/errors";
import type { Ta } from "@/lib/adminStrings";
import { useTa } from "@/lib/useTa";
import { formatShortDateTime } from "@/lib/dates";
import { formatPhoneDisplay } from "@/lib/format";
import { DEFAULT_COUNTRY, isCompletePhoneFor, toE164For, type CountryId } from "@/lib/phone";
import { useResource } from "@/lib/useResource";
import type { BranchRef, InviteCreated, PermissionCode, TeamInvite, TeamUser } from "@/types";
import { useAdminSession } from "./AdminLayout";


const formatUntil = formatShortDateTime;

/** Короткая подпись прав в списке: названия через запятую (полный набор — в окне «Права»). */
const permissionSummary = (ta: Ta, permissions: PermissionCode[] | undefined) =>
  (permissions ?? []).map((p) => ta.team.perm[p].label).join(", ") || ta.team.nothingChosen;

function EditForm({
  user,
  allowed,
  onClose,
  onSaved,
}: {
  user: TeamUser;
  allowed: readonly PermissionCode[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const ta = useTa();
  const t = ta.team;
  const [title, setTitle] = useState(user.title ?? "");
  const [permissions, setPermissions] = useState<PermissionCode[]>(user.permissions ?? []);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setFormError(null);
    setBusy(true);
    try {
      await updateTeamUser(user.id, { title: title.trim(), permissions });
      onSaved();
      onClose();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : t.actionFailed);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`${t.editTitle}: ${user.full_name}`}
      onClose={onClose}
      footer={
        <Button type="submit" form="edit-user-form" className="w-full" loading={busy}>
          {busy ? ta.common.saving : t.save}
        </Button>
      }
    >
      <form id="edit-user-form" onSubmit={submit} noValidate className="space-y-4">
        <PermissionPicker
          title={title}
          onTitle={setTitle}
          permissions={permissions}
          onPermissions={setPermissions}
          allowed={allowed}
        />
        {formError && <Alert>{formError}</Alert>}
      </form>
    </Modal>
  );
}

function InviteForm({
  branches,
  allowed,
  onClose,
  onCreated,
}: {
  branches: BranchRef[];
  allowed: readonly PermissionCode[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const ta = useTa();
  const t = ta.team;
  const [title, setTitle] = useState("");
  const [permissions, setPermissions] = useState<PermissionCode[]>(() => PRESET_MASTER.filter((p) => allowed.includes(p)));
  const [permissionsError, setPermissionsError] = useState<string | null>(null);
  const [branchId, setBranchId] = useState(branches[0]?.id ?? "");
  const [name, setName] = useState("");
  const [country, setCountry] = useState<CountryId>(DEFAULT_COUNTRY);
  const [digits, setDigits] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<InviteCreated | null>(null);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setFormError(null);
    // Телефон необязателен, но если начали вводить — он должен быть полным
    if (digits && !isCompletePhoneFor(country, digits)) return setPhoneError(t.errors.phone);
    setPhoneError(null);
    if (permissions.length === 0) return setPermissionsError(t.nothingChosen);
    setPermissionsError(null);
    setBusy(true);
    try {
      const res = await createTeamInvite({
        role: roleForPermissions(permissions),
        permissions,
        ...(title.trim() ? { title: title.trim() } : {}),
        organization_id: branchId,
        ...(digits ? { phone: toE164For(country, digits) } : {}),
        ...(name.trim() ? { full_name: name.trim() } : {}),
      });
      setCreated(res);
      onCreated();
    } catch (err) {
      if (err instanceof ApiError && err.code === "phone_already_registered") setPhoneError(err.message);
      else setFormError(err instanceof ApiError ? err.message : t.actionFailed);
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    return (
      <Modal
        title={t.linkTitle}
        onClose={onClose}
        footer={
          <Button className="w-full" onClick={onClose}>
            {t.done}
          </Button>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t.linkText}</p>
          <code className="block break-all rounded-lg bg-muted px-3 py-2 text-sm">{created.invite_url}</code>
          <CopyButton text={created.invite_url} />
          <p className="text-sm text-muted-foreground">{t.expires(formatUntil(created.expires_at))}</p>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title={t.inviteTitle}
      onClose={onClose}
      footer={
        <Button type="submit" form="invite-form" className="w-full" disabled={busy || !branchId}>
          {busy ? t.creating : t.create}
        </Button>
      }
    >
      <form id="invite-form" onSubmit={submit} noValidate className="space-y-4">
        <Field label={t.branch}>
          {({ id }) => (
            <select id={id} className={inputClass()} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t.name} aside={ta.common.optional} hint={t.nameHint}>
          {({ id, describedBy }) => (
            <Input id={id} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} aria-describedby={describedBy} />
          )}
        </Field>
        <Field label={t.phone} aside={ta.common.optional} hint={t.phoneHint} error={phoneError ?? undefined}>
          {({ id, describedBy, invalid }) => (
            <PhoneInput
              id={id}
              country={country}
              digits={digits}
              onChange={(v) => {
                setCountry(v.country);
                setDigits(v.digits);
              }}
              invalid={invalid}
              describedBy={describedBy}
            />
          )}
        </Field>
        <PermissionPicker
          title={title}
          onTitle={setTitle}
          permissions={permissions}
          onPermissions={setPermissions}
          allowed={allowed}
          error={permissionsError ?? undefined}
        />
        {formError && <Alert>{formError}</Alert>}
      </form>
    </Modal>
  );
}

function UserRow({
  user,
  isSelf,
  busy,
  confirming,
  onAsk,
  onCancel,
  onSet,
  onEdit,
  onResetPassword,
  onDelete,
}: {
  user: TeamUser;
  isSelf: boolean;
  busy: boolean;
  confirming: boolean;
  onAsk: () => void;
  onCancel: () => void;
  onSet: (active: boolean) => void;
  onEdit: () => void;
  onResetPassword: () => void;
  onDelete: () => void;
}) {
  const ta = useTa();
  const t = ta.team;
  return (
    <li className={`rounded-lg border border-border bg-surface p-3.5 ${user.is_active ? "" : "opacity-80"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium">
            {user.full_name}
            {isSelf && <span className="ml-2 text-sm font-normal text-muted-foreground">({t.you})</span>}
          </p>
          <p className="text-sm text-muted-foreground">
            {user.title ?? ta.roles[user.role]} · {user.organization_name ?? t.wholeNetwork} · {formatPhoneDisplay(user.phone)}
          </p>
          {user.role !== "OWNER" && (
            <p className="mt-0.5 text-xs text-muted-foreground">{permissionSummary(ta, user.permissions)}</p>
          )}
          {!user.is_active && <p className="text-sm text-danger">{t.inactive}</p>}
        </div>
        {user.role !== "OWNER" && !isSelf && (
          <div className="flex shrink-0 gap-1">
            {user.is_active && !confirming && (
              <Button size="md" variant="ghost" aria-label={`${t.edit}: ${user.full_name}`} onClick={onEdit}>
                {t.edit}
              </Button>
            )}
            {!user.is_active ? (
              <Button size="md" variant="outline" disabled={busy} onClick={() => onSet(true)}>
                {t.restore}
              </Button>
            ) : confirming ? null : (
              <Button size="md" variant="ghost" onClick={onAsk}>
                {t.dismiss}
              </Button>
            )}
            {!confirming && (
              <ActionMenu
                label={t.actions(user.full_name)}
                items={[
                  // Уволенному пароль не сбрасывают: войти он всё равно не сможет
                  ...(user.is_active ? [{ label: t.resetPassword, icon: <KeyRound />, onSelect: onResetPassword }] : []),
                  { label: t.remove, icon: <Trash2 />, danger: true, onSelect: onDelete },
                ]}
              />
            )}
          </div>
        )}
      </div>
      {confirming && (
        <div className="mt-3 space-y-2 border-t border-border pt-3">
          <p className="text-sm font-medium">{t.dismissAsk(user.full_name)}</p>
          <div className="flex gap-2">
            <Button size="md" variant="outline" disabled={busy} onClick={() => onSet(false)}>
              {ta.actions.yes}
            </Button>
            <Button size="md" variant="ghost" onClick={onCancel}>
              {ta.actions.no}
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

/** Подтверждение окончательного удаления сотрудника: напоминает про мягкий вариант — увольнение. */
function DeleteUserModal({ user, onClose, onDeleted }: { user: TeamUser; onClose: () => void; onDeleted: () => void }) {
  const ta = useTa();
  const t = ta.team;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await deleteTeamUser(user.id);
      onDeleted();
    } catch (err) {
      setError(err instanceof ApiError ? describeError(err) : t.actionFailed);
      setBusy(false);
    }
  }

  // Пока идёт удаление, окно не закрывается: иначе результат остался бы неизвестен
  const close = busy ? () => {} : onClose;
  return (
    <Modal
      title={t.removeTitle(user.full_name)}
      onClose={close}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" size="md" disabled={busy} onClick={close} className="w-full sm:w-auto">
            {t.cancel}
          </Button>
          <Button variant="danger" size="md" loading={busy} onClick={() => void confirm()} className="w-full sm:w-auto">
            {busy ? t.removing : t.removeConfirm}
          </Button>
        </div>
      }
    >
      <div className="space-y-3 text-sm">
        <p>{t.removeText}</p>
        <p className="text-muted-foreground">{t.removeHint}</p>
        {error && <Alert>{error}</Alert>}
      </div>
    </Modal>
  );
}

function InviteRow({
  invite,
  busy,
  onCopy,
  onReissue,
  onRevoke,
}: {
  invite: TeamInvite;
  busy: boolean;
  onCopy: () => void;
  onReissue: () => void;
  onRevoke: () => void;
}) {
  const ta = useTa();
  const t = ta.team;
  // Приглашения владельцев выдаёт администратор платформы: их ссылку кабинет не показывает
  const linkable = invite.role !== "OWNER";
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-dashed border-border bg-surface p-3.5">
      <div className="min-w-0">
        <p className="truncate font-medium">
          {invite.full_name ?? invite.title ?? ta.roles[invite.role]}
          {invite.full_name && (
            <span className="font-normal text-muted-foreground"> · {invite.title ?? ta.roles[invite.role]}</span>
          )}
          {invite.reset && <span className="ml-2 text-xs font-normal text-muted-foreground">({t.resetPending})</span>}
        </p>
        <p className="text-sm text-muted-foreground">
          {invite.organization_name ?? t.wholeNetwork}
          {invite.phone && ` · ${formatPhoneDisplay(invite.phone)}`} · {t.expires(formatUntil(invite.expires_at))}
        </p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {linkable && (
          <>
            <Button size="md" variant="outline" disabled={busy} onClick={onCopy}>
              <Copy className="size-4" aria-hidden />
              {t.copyLink}
            </Button>
            <Button size="md" variant="outline" disabled={busy} onClick={onReissue}>
              <RefreshCw className="size-4" aria-hidden />
              {t.newLink}
            </Button>
          </>
        )}
        <Button size="md" variant="ghost" disabled={busy} onClick={onRevoke}>
          {t.revoke}
        </Button>
      </div>
    </li>
  );
}

/** Команда: сотрудники, приглашения, увольнение. Раздел только для владельца (RequireRole в App). */
export default function TeamPage() {
  const ta = useTa();
  const t = ta.team;
  const session = useAdminSession();
  const { state, reload } = useResource(getTeam);
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<TeamUser | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [link, setLink] = useState<{ title: string; url: string; expiresAt: string; note?: string } | null>(null);
  const [removing, setRemoving] = useState<TeamUser | null>(null);
  const toast = useToast();

  /** Ссылку берём с сервера и сразу кладём в буфер; если браузер не дал скопировать — показываем её в окне. */
  async function copyInviteLink(invite: TeamInvite) {
    setBusy(true);
    setPageError(null);
    try {
      const res = await getTeamInviteLink(invite.id);
      if (await copyText(res.invite_url)) toast.success(t.linkCopied);
      else setLink({ title: t.linkAgainTitle, url: res.invite_url, expiresAt: res.expires_at });
    } catch (err) {
      // 409: приглашение создано до появления повторного показа — помогает только новая ссылка
      if (err instanceof ApiError && err.status === 409) setPageError(t.linkLost);
      else setPageError(`${t.actionFailed}: ${err instanceof ApiError ? describeError(err) : ""}`);
    } finally {
      setBusy(false);
    }
  }

  async function run(action: () => Promise<unknown>, success?: string) {
    setBusy(true);
    setConfirmId(null);
    setPageError(null);
    try {
      await action();
      reload();
      if (success) toast.success(success);
    } catch (err) {
      setPageError(`${t.actionFailed}: ${err instanceof ApiError ? describeError(err) : ""}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title={t.title}
        action={
          <Button size="md" onClick={() => setInviting(true)}>
            <UserPlus className="size-4" aria-hidden />
            {t.invite}
          </Button>
        }
      />
      {pageError && (
        <div className="mb-3">
          <Alert>{pageError}</Alert>
        </div>
      )}
      <ResourceGate state={state} onRetry={reload}>
        {({ users, invites }) => (
          <div className="space-y-6">
            <section aria-label={t.users} className="space-y-2">
              {users.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-6 text-center">
                  <p className="font-medium">{t.empty}</p>
                </div>
              ) : (
                <ul className="space-y-2">
                  {users.map((u) => (
                    <UserRow
                      key={u.id}
                      user={u}
                      isSelf={u.id === session.userId}
                      busy={busy}
                      confirming={confirmId === u.id}
                      onAsk={() => setConfirmId(u.id)}
                      onCancel={() => setConfirmId(null)}
                      onSet={(active) =>
                        void run(
                          () => updateTeamUser(u.id, { is_active: active }),
                          active ? ta.team.toast.restored(u.full_name) : ta.team.toast.dismissed(u.full_name),
                        )
                      }
                      onEdit={() => setEditing(u)}
                      onResetPassword={() =>
                        void run(async () => {
                          const res = await createTeamResetLink(u.id);
                          setLink({
                            title: t.resetTitle(u.full_name),
                            url: res.reset_url,
                            expiresAt: res.expires_at,
                            note: t.resetNote,
                          });
                        }, t.resetCreated)
                      }
                      onDelete={() => setRemoving(u)}
                    />
                  ))}
                </ul>
              )}
            </section>
            {invites.length > 0 && (
              <section aria-label={t.invites} className="space-y-2">
                <h2 className="text-sm font-medium text-muted-foreground">{t.invites}</h2>
                <ul className="space-y-2">
                  {invites.map((i) => (
                    <InviteRow
                      key={i.id}
                      invite={i}
                      busy={busy}
                      onCopy={() => void copyInviteLink(i)}
                      onReissue={() =>
                        void run(async () => {
                          const res = await reissueTeamInvite(i.id);
                          setLink({
                            title: t.newLinkTitle,
                            url: res.invite_url,
                            expiresAt: res.expires_at,
                            note: t.newLinkNote,
                          });
                        }, ta.team.toast.linkCreated)
                      }
                      onRevoke={() => void run(() => revokeTeamInvite(i.id), ta.team.toast.inviteRevoked)}
                    />
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </ResourceGate>
      {inviting && (
        <InviteForm
          branches={session.branches}
          allowed={session.permissions}
          onClose={() => setInviting(false)}
          onCreated={() => {
            reload();
            toast.success(ta.team.toast.inviteCreated);
          }}
        />
      )}
      {link && (
        <InviteLinkModal title={link.title} url={link.url} expiresAt={link.expiresAt} note={link.note} onClose={() => setLink(null)} />
      )}
      {removing && (
        <DeleteUserModal
          user={removing}
          onClose={() => setRemoving(null)}
          onDeleted={() => {
            toast.success(t.removed(removing.full_name));
            setRemoving(null);
            reload();
          }}
        />
      )}
      {editing && (
        <EditForm user={editing} allowed={session.permissions} onClose={() => setEditing(null)} onSaved={() => {
            reload();
            toast.success(ta.team.toast.saved);
          }} />
      )}
    </>
  );
}
