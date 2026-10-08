import { Check, Copy, MessageCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError } from "@/api/client";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ownerMessage, whatsappLink } from "@/lib/superadminMessage";
import { copyText } from "@/lib/tickets";
import type { SuperadminOrgLinks } from "@/types";

export const API_DISABLED = "Вход суперадмина выключен: на сервере не задан SUPERADMIN_API_KEY";

/** Понятное сообщение по ответу API. «Not Found» — суперадминка выключена (иначе 404 несёт своё сообщение). */
export function describeError(err: unknown): string {
  if (!(err instanceof ApiError)) return "Что-то пошло не так. Повторите попытку";
  if (err.status === 401) return "Сессия закончилась. Войдите заново";
  if (err.status === 404 && err.message === "Not Found") return API_DISABLED;
  if (err.status === 429) return `Слишком много попыток. Повторите через ${err.retryAfter ?? 60} с`;
  return err.message;
}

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

export function CopyButton({ text, label = "Копировать" }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "done" | "fail">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const id = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(id);
  }, [state]);
  return (
    <Button variant="outline" size="md" onClick={async () => setState((await copyText(text)) ? "done" : "fail")}>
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
          <CopyButton text={url} />
        </div>
      ) : (
        <Alert tone="info">Ссылка недоступна: на сервере не задан TELEGRAM_BOT_USERNAME.</Alert>
      )}
      <p className="text-sm text-muted-foreground">{hint}</p>
    </div>
  );
}

/** Ссылки СТО + готовое сообщение владельцу. phone — номер СТО (E.164) для «Открыть в WhatsApp». */
export function LinksContent({ links, phone }: { links: SuperadminOrgLinks; phone: string }) {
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
      <div className="space-y-2">
        <p className="text-sm font-medium">Сообщение владельцу для WhatsApp</p>
        <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-sm">
          {message}
        </pre>
        <div className="flex flex-wrap gap-2">
          <CopyButton text={message} label="Копировать сообщение" />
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
