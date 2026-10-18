import { useEffect, useState } from "react";
import { getOrganizationLinks, issueBindLink } from "@/api/superadmin";
import { Modal } from "@/components/admin/Modal";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import type { SuperadminOrgLinks } from "@/types";
import { describeError, LinksContent } from "./shared";

interface Props {
  orgId: string;
  slug: string;
  name: string;
  phone: string;
  /** Уже известные ссылки (сразу после создания СТО): повторный запрос не нужен */
  preset?: SuperadminOrgLinks;
  title?: string;
  onClose: () => void;
}

/** «Ссылки привязки»: токен привязки хранится только хэшем, поэтому ссылки бота показываются один раз —
    при создании СТО или по кнопке «Новая ссылка» (прежняя ссылка при этом перестаёт работать). */
export function LinksModal({ orgId, slug, name, phone, preset, title, onClose }: Props) {
  const [links, setLinks] = useState<SuperadminOrgLinks | null>(preset ?? null);
  const [bindShown, setBindShown] = useState(Boolean(preset));
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [issuing, setIssuing] = useState(false);
  const [issueError, setIssueError] = useState<string | null>(null);

  async function reissue() {
    setIssuing(true);
    setIssueError(null);
    try {
      const fresh = await issueBindLink(orgId);
      setLinks((l) =>
        l && {
          ...l,
          bind_url: fresh.bind_url,
          bind_group_url: fresh.bind_group_url,
          bind_link_expires_at: fresh.expires_at,
        },
      );
      setBindShown(true);
    } catch (e) {
      setIssueError(describeError(e));
    } finally {
      setIssuing(false);
    }
  }

  useEffect(() => {
    if (preset) return;
    let alive = true;
    setError(null);
    getOrganizationLinks(slug)
      .then((l) => alive && setLinks(l))
      .catch((e) => alive && setError(describeError(e)));
    return () => {
      alive = false;
    };
  }, [slug, preset, attempt]);

  return (
    <Modal title={title ?? `Ссылки: ${name}`} onClose={onClose}>
      {links ? (
        <LinksContent
          links={links}
          phone={phone}
          bindShown={bindShown}
          onReissue={() => void reissue()}
          reissuing={issuing}
          reissueError={issueError}
        />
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
