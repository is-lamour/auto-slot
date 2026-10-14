import { Plus } from "lucide-react";
import { useState } from "react";
import { listServices, updateService } from "@/api/admin";
import { PageHeader, ResourceGate } from "@/components/admin/ResourceGate";
import { ServiceForm } from "@/components/admin/ServiceForm";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { describeError } from "@/lib/errors";
import { useTa } from "@/lib/useTa";
import { formatDuration, formatPrice } from "@/lib/format";
import { useResource } from "@/lib/useResource";
import type { AdminService } from "@/types";
import { useAdminOrg } from "./AdminLayout";


function ServiceRow({
  service,
  currency,
  busy,
  onEdit,
  onToggle,
}: {
  service: AdminService;
  currency: string;
  busy: boolean;
  onEdit: () => void;
  onToggle: (active: boolean) => void;
}) {
  const ta = useTa();
  const t = ta.services;
  const [confirming, setConfirming] = useState(false);
  return (
    <li className="rounded-lg border border-border bg-surface p-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">{service.name}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {formatDuration(service.duration_minutes)} · {formatPrice(service.price, currency)}
          </p>
          {service.description && <p className="mt-1 text-sm text-muted-foreground">{service.description}</p>}
        </div>
        <Button size="md" variant="outline" onClick={onEdit} aria-label={`${ta.common.edit}: ${service.name}`}>
          {ta.common.edit}
        </Button>
      </div>
      <div className="mt-3 border-t border-border pt-3">
        {!service.is_active ? (
          <Button size="md" variant="ghost" disabled={busy} onClick={() => onToggle(true)}>
            {ta.common.restore}
          </Button>
        ) : confirming ? (
          <div className="space-y-2">
            <p className="text-sm font-medium">{t.archiveAsk}</p>
            <p className="text-sm text-muted-foreground">{t.archiveHint}</p>
            <div className="flex gap-2">
              <Button
                size="md"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setConfirming(false);
                  onToggle(false);
                }}
              >
                {ta.actions.yes}
              </Button>
              <Button size="md" variant="ghost" onClick={() => setConfirming(false)}>
                {ta.actions.no}
              </Button>
            </div>
          </div>
        ) : (
          <Button size="md" variant="ghost" onClick={() => setConfirming(true)}>
            {t.archiveBtn}
          </Button>
        )}
      </div>
    </li>
  );
}

export default function ServicesPage() {
  const ta = useTa();
  const t = ta.services;
  const org = useAdminOrg();
  const { state, reload, setData } = useResource(listServices);
  const [editing, setEditing] = useState<AdminService | "new" | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  const upsert = (s: AdminService) =>
    setData((list) => (list.some((x) => x.id === s.id) ? list.map((x) => (x.id === s.id ? s : x)) : [...list, s]));

  const toggle = async (s: AdminService, is_active: boolean) => {
    setBusyId(s.id);
    setError(null);
    try {
      upsert(await updateService(s.id, { is_active }));
      toast.success(is_active ? ta.services.toast.restored(s.name) : ta.services.toast.archived(s.name));
    } catch (err) {
      setError(`${ta.common.saveFailed}: ${describeError(err)}`);
    } finally {
      setBusyId(null);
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
      {error && (
        <div className="mb-3">
          <Alert>{error}</Alert>
        </div>
      )}
      <ResourceGate state={state} onRetry={reload}>
        {(services) => {
          const active = services.filter((s) => s.is_active);
          const archived = services.filter((s) => !s.is_active);
          const row = (s: AdminService) => (
            <ServiceRow key={s.id} service={s} currency={org.currency} busy={busyId === s.id} onEdit={() => setEditing(s)} onToggle={(a) => void toggle(s, a)} />
          );
          return services.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-6 text-center">
              <p className="font-medium">{t.empty}</p>
              <p className="mt-1 text-sm text-muted-foreground">{t.emptyHint}</p>
            </div>
          ) : (
            <div className="space-y-6">
              {active.length > 0 && (
                <section aria-label={t.active}>
                  <ul className="space-y-2">{active.map(row)}</ul>
                </section>
              )}
              {archived.length > 0 && (
                <section aria-label={t.archive}>
                  <h2 className="mb-2 text-sm font-medium text-muted-foreground">{t.archive}</h2>
                  <ul className="space-y-2 opacity-80">{archived.map(row)}</ul>
                </section>
              )}
            </div>
          );
        }}
      </ResourceGate>
      {editing && (
        <ServiceForm
          service={editing === "new" ? null : editing}
          currency={org.currency}
          onClose={() => setEditing(null)}
          onSaved={(s) => {
            upsert(s);
            toast.success(editing === "new" ? ta.services.toast.added(s.name) : ta.services.toast.saved);
            setEditing(null);
          }}
        />
      )}
    </>
  );
}
