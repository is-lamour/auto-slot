import { Check, Copy, MessageCircle, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { ownerMessage, whatsappLink } from "@/lib/superadminMessage";
import { copyText } from "@/lib/tickets";
import type { SuperadminOrgLinks } from "@/types";

export { API_DISABLED, describeError } from "@/lib/errors";

/** Закрытая страница: свой заголовок вкладки и запрет индексации поисковиками. */
export function useClosedPage(title: string) {
  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    const prevTitle = document.title;
    document.title = title;
    return () => {
      meta.remove();
      document.title = prevTitle;
    };
  }, [title]);
}

export function CopyButton({
  text,
  label = "Копировать",
  copiedMessage = "Скопировано",
}: {
  text: string;
  label?: string;
  /** Текст тоста после успешного копирования */
  copiedMessage?: string;
}) {
  const [state, setState] = useState<"idle" | "done" | "fail">("idle");
  const toast = useToast();
  useEffect(() => {
    if (state === "idle") return;
    const id = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(id);
  }, [state]);

  async function copy() {
    const ok = await copyText(text);
    setState(ok ? "done" : "fail");
    if (ok) toast.success(copiedMessage);
    else toast.error("Не удалось скопировать. Выделите текст и скопируйте вручную");
  }

  return (
    <Button variant="outline" size="md" onClick={() => void copy()}>
      {state === "done" ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      {state === "done" ? "Скопировано" : state === "fail" ? "Не удалось" : label}
    </Button>
  );
}

export function LinkRow({ title, hint, url }: { title: string; hint: string; url: string | null }) {
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">{title}</p>
      {url ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <code className="min-w-0 flex-1 break-all rounded-lg bg-muted px-3 py-2 text-sm">{url}</code>
          <CopyButton text={url} copiedMessage="Ссылка скопирована" />
        </div>
      ) : (
        <Alert tone="info">Ссылка недоступна: на сервере не задан TELEGRAM_BOT_USERNAME.</Alert>
      )}
      <p className="text-sm text-muted-foreground">{hint}</p>
    </div>
  );
}

const formatExpiry = (iso: string) =>
  new Date(iso).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

interface LinksContentProps {
  links: SuperadminOrgLinks;
  /** Номер СТО (E.164) для «Открыть в WhatsApp» */
  phone: string;
  /** Ссылки привязки видны только сразу после выпуска; иначе показываем кнопку «Новая ссылка» */
  bindShown: boolean;
  onReissue: () => void;
  reissuing?: boolean;
  reissueError?: string | null;
}

/** Ссылки СТО + готовое сообщение владельцу. */
export function LinksContent({ links, phone, bindShown, onReissue, reissuing = false, reissueError }: LinksContentProps) {
  const message = ownerMessage(links);
  return (
    <div className="space-y-5">
      {links.telegram_linked && (
        <Alert tone="info">
          Это СТО уже привязано к Telegram. Если владелец откроет ссылку привязки, записи начнут приходить в новый
          чат, а прежний перестанет их получать.
        </Alert>
      )}
      <LinkRow
        title="Страница записи для клиентов"
        url={links.booking_url}
        hint="Её владелец ставит в 2ГИС, Instagram и статус WhatsApp."
      />
      {bindShown ? (
        <>
          <LinkRow
            title="Привязка бота к рабочей группе"
            url={links.bind_group_url}
            hint="Рекомендуется: записи приходят в группу мастеров. Привязывает администратор группы. Ссылка одноразовая: после привязки личная ссылка тоже перестанет работать."
          />
          <LinkRow
            title="Привязка бота к личному чату"
            url={links.bind_url}
            hint="Если группы нет: записи приходят владельцу в личные сообщения."
          />
          <Alert tone="info">
            Эти ссылки показаны один раз: после закрытия окна их не восстановить, только выпустить новые.
            {links.bind_link_expires_at ? ` Действуют до ${formatExpiry(links.bind_link_expires_at)}.` : " Действуют 7 дней."}
          </Alert>
        </>
      ) : (
        <Alert tone="info">
          Ссылки привязки бота показываются один раз, при выпуске, и действуют 7 дней.
          {links.bind_link_expires_at
            ? ` Выпущенная ранее ссылка действует до ${formatExpiry(links.bind_link_expires_at)}, но показать её снова нельзя.`
            : " Активной ссылки нет."}{" "}
          Нужна ссылка — выпустите новую.
        </Alert>
      )}
      <div className="space-y-2">
        <Button variant="outline" size="md" loading={reissuing} onClick={onReissue}>
          <RefreshCw className="size-4" aria-hidden />
          Новая ссылка
        </Button>
        <p className="text-sm text-muted-foreground">Прежняя ссылка привязки сразу перестанет работать.</p>
        {reissueError && <Alert>{reissueError}</Alert>}
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">Сообщение владельцу для WhatsApp</p>
        <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-sm">
          {message}
        </pre>
        <div className="flex flex-wrap gap-2">
          <CopyButton text={message} label="Копировать сообщение" copiedMessage="Сообщение скопировано" />
          <a
            href={whatsappLink(phone, message)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-border bg-surface px-4 text-[15px] font-medium hover:bg-muted"
          >
            <MessageCircle className="size-4" aria-hidden />
            Открыть в WhatsApp
          </a>
        </div>
      </div>
    </div>
  );
}
