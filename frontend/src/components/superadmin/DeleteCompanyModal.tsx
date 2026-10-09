import { deleteCompany } from "@/api/superadmin";
import type { SuperadminCompany } from "@/types";
import { ConfirmDeleteModal } from "./ConfirmDeleteModal";

/** Удаление сети без филиалов. Сервер всё равно проверит филиалы и ответит 409, если они появились. */
export function DeleteCompanyModal({
  company,
  onClose,
  onDeleted,
}: {
  company: SuperadminCompany;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const owner = company.owner;
  const hasOwner = owner && (owner.state === "active" || owner.state === "disabled");
  return (
    <ConfirmDeleteModal
      title={`Удалить сеть «${company.name}»?`}
      entityName={company.name}
      confirmLabel="Удалить сеть"
      onClose={onClose}
      onConfirm={async () => {
        await deleteCompany(company.id);
        onDeleted();
      }}
    >
      <p>
        Это действие <b>необратимо</b>. Сеть будет удалена
        {company.slug && (
          <>
            , адрес витрины <code>/b/{company.slug}</code> освободится
          </>
        )}
        .
      </p>
      <p>
        {hasOwner
          ? `Вместе с ней будет удалён аккаунт владельца (${owner.name ?? "без имени"}) и неиспользованные приглашения: он потеряет доступ сразу, а его номер можно будет зарегистрировать заново.`
          : "Неиспользованные приглашения владельца тоже будут удалены."}
      </p>
    </ConfirmDeleteModal>
  );
}
