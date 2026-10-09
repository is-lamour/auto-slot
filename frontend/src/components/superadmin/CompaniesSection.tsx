import { Network, Pencil, Plus, UserPlus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import type { SuperadminCompany, SuperadminOrgListItem } from "@/types";
import { CompanyDetailModal } from "./CompanyDetailModal";
import { CompanyFormModal } from "./CompanyFormModal";
import { OwnerInviteModal } from "./OwnerInviteModal";

type Modal =
  | { kind: "create" }
  | { kind: "edit"; company: SuperadminCompany }
  | { kind: "detail"; company: SuperadminCompany }
  | { kind: "invite"; company: SuperadminCompany };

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
  const close = () => setModal(null);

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

      {companies.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-8 text-center text-muted-foreground">
          Сетей пока нет. Нажмите «Новая сеть», затем привяжите к ней СТО и пригласите владельца.
        </div>
      ) : (
        <ul className="space-y-2">
          {companies.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface px-4 py-3">
              <div className="min-w-0">
                <p className="truncate font-semibold">{c.name}</p>
                <p className="text-sm text-muted-foreground">
                  {c.slug ? <code>/b/{c.slug}</code> : "без витрины"} · филиалов: {c.branches_count}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="md" aria-label={`Открыть сеть: ${c.name}`} onClick={() => setModal({ kind: "detail", company: c })}>
                  <Network className="size-4" aria-hidden />
                  Открыть
                </Button>
                <Button size="md" variant="outline" aria-label={`Пригласить владельца: ${c.name}`} onClick={() => setModal({ kind: "invite", company: c })}>
                  <UserPlus className="size-4" aria-hidden />
                  Пригласить владельца
                </Button>
                <Button size="md" variant="outline" aria-label={`Редактировать сеть: ${c.name}`} onClick={() => setModal({ kind: "edit", company: c })}>
                  <Pencil className="size-4" aria-hidden />
                  Редактировать
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {modal?.kind === "create" && (
        <CompanyFormModal
          onClose={close}
          onSaved={(company) => {
            onChanged();
            setModal({ kind: "detail", company });
          }}
        />
      )}
      {modal?.kind === "edit" && (
        <CompanyFormModal
          company={modal.company}
          onClose={close}
          onSaved={() => {
            onChanged();
            close();
          }}
        />
      )}
      {modal?.kind === "detail" && (
        <CompanyDetailModal
          company={modal.company}
          orgs={orgs}
          onClose={close}
          onChanged={onChanged}
          onInviteOwner={() => setModal({ kind: "invite", company: modal.company })}
          onCreateBranch={() => {
            close();
            onCreateBranch(modal.company.id);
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
