import { useEffect, useState } from "react";
import { getOrganizationLinks } from "@/api/superadmin";
import { Modal } from "@/components/admin/Modal";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import type { SuperadminOrgLinks } from "@/types";
import { describeError, LinksContent } from "./shared";

interface Props {
  apiKey: string;
  slug: string;
  name: string;
  phone: string;
  /** Уже известные ссылки (сразу после создания СТО): повторный запрос не нужен */
  preset?: SuperadminOrgLinks;
  title?: string;
  onClose: () => void;
}

/** «Ссылки привязки»: ссылки берутся отдельным запросом, в общем списке токенов нет. */
export function LinksModal({ apiKey, slug, name, phone, preset, title, onClose }: Props) {
  const [links, setLinks] = useState<SuperadminOrgLinks | null>(preset ?? null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (preset) return;
    let alive = true;
    setError(null);
    getOrganizationLinks(apiKey, slug)
      .then((l) => alive && setLinks(l))
      .catch((e) => alive && setError(describeError(e)));
    return () => {
      alive = false;
    };
  }, [apiKey, slug, preset, attempt]);

  return (
    <Modal title={title ?? `Ссылки: ${name}`} onClose={onClose}>
      {links ? (
        <LinksContent links={links} phone={phone} />
      ) : error ? (
        <div className="space-y-3">
          <Alert>{error}</Alert>
          <Button variant="outline" size="md" onClick={() => setAttempt((n) => n + 1)}>
            Повторить
          </Button>
        </div>
      ) : (
        <p role="status" className="text-muted-foreground">
          Загружаем ссылки…
        </p>
      )}
    </Modal>
  );
}
