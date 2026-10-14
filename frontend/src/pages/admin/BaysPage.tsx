import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { useState } from "react";
import { createBay, listBays, updateBay } from "@/api/admin";
import type { ApiError } from "@/api/client";
import { Modal } from "@/components/admin/Modal";
import { PageHeader, ResourceGate } from "@/components/admin/ResourceGate";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { describeError } from "@/lib/errors";
import { useTa } from "@/lib/useTa";
import { useResource } from "@/lib/useResource";
import type { AdminBay } from "@/types";


const sortBays = (list: AdminBay[]) => [...list].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));

function BayForm({ bay, onClose, onSaved }: { bay: AdminBay | null; onClose: () => void; onSaved: (b: AdminBay) => void }) {
  const ta = useTa();
  const t = ta.bays;
  const [name, setName] = useState(bay?.name ?? "");
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setFormError(null);
    if (!name.trim()) return setError(t.error);
    setError(null);
    setBusy(true);
    try {
      onSaved(bay ? await updateBay(bay.id, { name: name.trim() }) : await createBay({ name: name.trim() }));
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr.fieldErrors?.name) setError(apiErr.fieldErrors.name);
      else setFormError(`${ta.common.saveFailed}: ${describeError(err)}`);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={bay ? t.renameTitle : t.addTitle}
      onClose={onClose}
      footer={
        <Button type="submit" form="bay-form" className="w-full" loading={busy}>
          {busy ? ta.common.saving : ta.common.save}
        </Button>
      }
    >
      <form
        id="bay-form"
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {formError && <Alert>{formError}</Alert>}
        <Field label={t.name} error={error ?? undefined}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              autoFocus
              autoComplete="off"
              placeholder={t.namePlaceholder}
              aria-describedby={describedBy}
              invalid={invalid}
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
      </form>
    </Modal>
  );
}

export default function BaysPage() {
  const ta = useTa();
  const t = ta.bays;
  const { state, reload, setData } = useResource(listBays);
  const [editing, setEditing] = useState<AdminBay | "new" | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pageError, setPageError] = useState<string | null>(null);
  const toast = useToast();

  const upsert = (b: AdminBay) =>
    setData((list) => sortBays(list.some((x) => x.id === b.id) ? list.map((x) => (x.id === b.id ? b : x)) : [...list, b]));

  const setRowError = (id: string, msg: string | null) =>
    setErrors((e) => {
      const next = { ...e };
      if (msg) next[id] = msg;
      else delete next[id];
      return next;
    });

  const setActive = async (bay: AdminBay, is_active: boolean) => {
    setBusy(true);
    setConfirmId(null);
    setRowError(bay.id, null);
    try {
      upsert(await updateBay(bay.id, { is_active }));
      toast.success(is_active ? ta.bays.toast.enabled(bay.name) : ta.bays.toast.disabled(bay.name));
    } catch (err) {
      const apiErr = err as ApiError;
      setRowError(bay.id, apiErr.status === 409 ? t.hasBookings : `${ta.common.saveFailed}: ${describeError(err)}`);
    } finally {
      setBusy(false);
    }
  };

  /** Переставляет пост и нумерует весь список заново 1…n (одинаковые sort_order не мешают порядку). */
  const move = async (list: AdminBay[], bay: AdminBay, delta: -1 | 1) => {
    const ordered = sortBays(list);
    const from = ordered.findIndex((b) => b.id === bay.id);
    const to = from + delta;
    if (to < 0 || to >= ordered.length) return;
    [ordered[from], ordered[to]] = [ordered[to], ordered[from]];
    const changed = ordered.map((b, i) => ({ b, order: i + 1 })).filter(({ b, order }) => b.sort_order !== order);
    setBusy(true);
    setPageError(null);
    try {
      for (const { b, order } of changed) await updateBay(b.id, { sort_order: order });
    } catch (err) {
      setPageError(`${ta.common.saveFailed}: ${describeError(err)}`);
    } finally {
      setBusy(false);
      reload();
    }
  };

  return (
    <>
      <PageHeader
        title={t.title}
        action={
          <Button size="md" onClick={() => setEditing("new")}>
            <Plus className="size-4" aria-hidden />
            {t.add}
          </Button>
        }
      />
      {pageError && (
        <div className="mb-3">
          <Alert>{pageError}</Alert>
        </div>
      )}
      <ResourceGate state={state} onRetry={reload}>
        {(bays) => {
          const ordered = sortBays(bays);
          const activeCount = ordered.filter((b) => b.is_active).length;
          if (ordered.length === 0)
            return (
              <div className="rounded-lg border border-dashed border-border p-6 text-center">
                <p className="font-medium">{t.empty}</p>
                <p className="mt-1 text-sm text-muted-foreground">{t.emptyHint}</p>
              </div>
            );
          return (
            <div className="space-y-3">
              {activeCount === 0 && <Alert tone="info">{t.emptyHint}</Alert>}
              <ul className="space-y-2">
                {ordered.map((bay, i) => (
                  <li key={bay.id} className={`rounded-lg border border-border bg-surface p-3.5 ${bay.is_active ? "" : "opacity-80"}`}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{bay.name}</p>
                        {!bay.is_active && <p className="text-sm text-muted-foreground">{ta.common.archived}</p>}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          aria-label={`${t.moveUp}: ${bay.name}`}
                          disabled={busy || i === 0}
                          onClick={() => void move(bays, bay, -1)}
                          className="flex size-10 items-center justify-center rounded-md hover:bg-muted disabled:opacity-30"
                        >
                          <ArrowUp className="size-4" aria-hidden />
                        </button>
                        <button
                          type="button"
                          aria-label={`${t.moveDown}: ${bay.name}`}
                          disabled={busy || i === ordered.length - 1}
                          onClick={() => void move(bays, bay, 1)}
                          className="flex size-10 items-center justify-center rounded-md hover:bg-muted disabled:opacity-30"
                        >
                          <ArrowDown className="size-4" aria-hidden />
                        </button>
                        <Button size="md" variant="outline" onClick={() => setEditing(bay)} aria-label={`${ta.common.edit}: ${bay.name}`}>
                          {ta.common.edit}
                        </Button>
                      </div>
                    </div>

                    {errors[bay.id] && (
                      <div className="mt-3">
                        <Alert>{errors[bay.id]}</Alert>
                      </div>
                    )}

                    <div className="mt-3 border-t border-border pt-3">
                      {!bay.is_active ? (
                        <Button size="md" variant="ghost" disabled={busy} onClick={() => void setActive(bay, true)}>
                          {ta.common.restore}
                        </Button>
                      ) : confirmId === bay.id ? (
                        <div className="space-y-2">
                          <p className="text-sm font-medium">{t.archiveAsk}</p>
                          <div className="flex gap-2">
                            <Button size="md" variant="outline" disabled={busy} onClick={() => void setActive(bay, false)}>
                              {ta.actions.yes}
                            </Button>
                            <Button size="md" variant="ghost" onClick={() => setConfirmId(null)}>
                              {ta.actions.no}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <Button size="md" variant="ghost" onClick={() => setConfirmId(bay.id)}>
                          {t.archiveBtn}
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          );
        }}
      </ResourceGate>
      {editing && (
        <BayForm
          bay={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(b) => {
            upsert(b);
            toast.success(editing === "new" ? ta.bays.toast.added(b.name) : ta.bays.toast.saved);
            setEditing(null);
          }}
        />
      )}
    </>
  );
}
