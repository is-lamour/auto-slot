import { useEffect, useState } from "react";
import { deleteOrganization, getOrgDeletionImpact } from "@/api/superadmin";
import { Alert } from "@/components/ui/Alert";
import { Skeleton } from "@/components/ui/Skeleton";
import type { SuperadminOrgDeletionImpact, SuperadminOrgListItem } from "@/types";
import { ConfirmDeleteModal } from "./ConfirmDeleteModal";

const plural = (n: number, one: string, few: string, many: string) => {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
};

/** Удаление СТО: показывает, сколько данных исчезнет (в том числе предстоящих записей), и требует ввести название. */
export function DeleteOrgModal({
  org,
  onClose,
  onDeleted,
}: {
  org: SuperadminOrgListItem;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [impact, setImpact] = useState<SuperadminOrgDeletionImpact | null>(null);
  const [impactFailed, setImpactFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    getOrgDeletionImpact(org.id)
      .then((res) => alive && setImpact(res))
      .catch(() => alive && setImpactFailed(true));
    return () => {
      alive = false;
    };
  }, [org.id]);

  return (
    <ConfirmDeleteModal
      title={`Удалить СТО «${org.name}»?`}
      entityName={org.name}
      confirmLabel="Удалить СТО"
      onClose={onClose}
      onConfirm={async () => {
        await deleteOrganization(org.id);
        onDeleted();
      }}
    >
      <p>
        Это действие <b>необратимо</b>. Вместе с СТО будут удалены все его записи, посты, услуги, график, сотрудники и
        приглашения. Адрес <code>/b/{org.slug}</code> и привязка Telegram освободятся.
      </p>
      {!impact && !impactFailed && (
        <div aria-busy="true" aria-label="Считаем, что будет удалено" className="space-y-2">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      )}
      {impactFailed && (
        <Alert tone="info">Не удалось посчитать, сколько данных будет удалено. Удаление всё равно сработает.</Alert>
      )}
      {impact && (
        <ul className="list-inside list-disc space-y-0.5">
          <li>
            Записей: <b>{impact.bookings_total}</b>
          </li>
          <li>
            Сотрудников: <b>{impact.staff}</b>
          </li>
          <li>
            Неиспользованных приглашений: <b>{impact.invites}</b>
          </li>
        </ul>
      )}
      {impact && impact.bookings_upcoming_active > 0 && (
        <Alert>
          У СТО {impact.bookings_upcoming_active}{" "}
          {plural(impact.bookings_upcoming_active, "предстоящая запись", "предстоящие записи", "предстоящих записей")}.
          Они будут удалены, клиенты не получат уведомление об отмене.
        </Alert>
      )}
    </ConfirmDeleteModal>
  );
}
