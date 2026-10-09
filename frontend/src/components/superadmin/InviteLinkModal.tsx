import { Modal } from "@/components/admin/Modal";
import { Button } from "@/components/ui/Button";
import { CopyButton } from "./shared";

const formatUntil = (iso: string) =>
  new Date(iso).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Готовая ссылка-приглашение: её можно скопировать и отправить в мессенджер. */
export function InviteLinkModal({
  title,
  url,
  expiresAt,
  note,
  onClose,
}: {
  title: string;
  url: string;
  expiresAt: string;
  note?: string;
  onClose: () => void;
}) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <Button className="w-full" onClick={onClose}>
          Готово
        </Button>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {note ?? "Отправьте ссылку в мессенджере."} Ссылка одноразовая и действует до {formatUntil(expiresAt)}.
        </p>
        <code className="block break-all rounded-lg bg-muted px-3 py-2 text-sm">{url}</code>
        <CopyButton text={url} label="Копировать ссылку" copiedMessage="Ссылка скопирована" />
      </div>
    </Modal>
  );
}
