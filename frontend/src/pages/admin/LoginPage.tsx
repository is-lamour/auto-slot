import { Send } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { getPublicConfig } from "@/api/public";
import { Alert } from "@/components/ui/Alert";
import { ta } from "@/lib/adminStrings";

/** В админку нет пароля: вход — по ссылке из Telegram-бота. Кнопка открывает бота сразу с командой входа
    (t.me/<бот>?start=login) — мастеру остаётся нажать «Запустить» и открыть присланную ссылку. */
export default function LoginPage() {
  const expired = (useLocation().state as { expired?: boolean } | null)?.expired;
  const [bot, setBot] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getPublicConfig()
      .then((cfg) => alive && setBot(cfg.telegram_bot_username))
      .catch(() => {}); // без имени бота остаётся текстовая инструкция
    return () => {
      alive = false;
    };
  }, []);

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 px-4 py-10">
      <span className="flex size-12 items-center justify-center rounded-lg bg-brand text-brand-foreground">
        <Send className="size-6" aria-hidden />
      </span>
      <h1 className="text-2xl font-semibold">{ta.login.title}</h1>
      {expired && <Alert tone="info">{ta.login.expired}</Alert>}
      {bot ? (
        <>
          <p className="text-muted-foreground">{ta.login.textWithButton}</p>
          <a
            href={`https://t.me/${encodeURIComponent(bot)}?start=login`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-brand px-5 text-base font-semibold text-brand-foreground transition-[filter] hover:brightness-95 active:brightness-90"
          >
            <Send className="size-4" aria-hidden />
            {ta.login.openBot}
          </a>
        </>
      ) : (
        <p className="text-muted-foreground">{ta.login.text}</p>
      )}
      <p className="text-sm text-muted-foreground">{ta.login.hint}</p>
    </main>
  );
}
