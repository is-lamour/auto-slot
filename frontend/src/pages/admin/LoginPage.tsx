import { Send } from "lucide-react";
import { useLocation } from "react-router-dom";
import { Alert } from "@/components/ui/Alert";
import { ta } from "@/lib/adminStrings";

/** В админку нет пароля: вход — по ссылке из Telegram-бота (/login). */
export default function LoginPage() {
  const expired = (useLocation().state as { expired?: boolean } | null)?.expired;
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 px-4 py-10">
      <span className="flex size-12 items-center justify-center rounded-lg bg-brand text-brand-foreground">
        <Send className="size-6" aria-hidden />
      </span>
      <h1 className="text-2xl font-semibold">{ta.login.title}</h1>
      {expired && <Alert tone="info">{ta.login.expired}</Alert>}
      <p className="text-muted-foreground">{ta.login.text}</p>
      <p className="text-sm text-muted-foreground">{ta.login.hint}</p>
    </main>
  );
}
