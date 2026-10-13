import { ArrowUpRight, LogIn } from "lucide-react";
import { useState } from "react";
import { ApiError } from "@/api/client";
import { demoLogin, type DemoRole } from "@/api/public";
import { cn } from "@/lib/cn";
import { linkButtonClass } from "./LinkButton";
import { WHATSAPP_DEMO_FALLBACK_URL } from "./config";

const errorText = (err: unknown) => {
  if (err instanceof ApiError) {
    if (err.status === 429) return "Слишком много попыток. Подождите минуту и повторите.";
    if (err.status === 0) return "Нет связи с сервером. Проверьте интернет и повторите.";
    if (err.status === 404 || err.status === 503) return "Демо-кабинет сейчас недоступен.";
  }
  return "Не удалось открыть демо-кабинет.";
};

/** Кнопка «Войти в демо-кабинет …»: просит у сервера одноразовую ссылку и открывает её в новой вкладке.
    Вкладка открывается сразу по клику (после await браузер счёл бы её рекламой), затем в неё подставляется ссылка. */
export function DemoLoginButton({
  role,
  label,
  className,
}: {
  role: DemoRole;
  label: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Браузер заблокировал новую вкладку: даём ссылку, которую можно нажать вручную */
  const [manualUrl, setManualUrl] = useState<string | null>(null);

  async function enter() {
    if (busy) return;
    setError(null);
    setManualUrl(null);
    const tab = window.open("", "_blank");
    if (tab) {
      tab.opener = null;
      tab.document.title = "AutoSlot — демо-кабинет";
      tab.document.body.textContent = "Готовим вход в демо-кабинет…";
    }
    setBusy(true);
    try {
      const res = await demoLogin(role);
      if (tab) tab.location.href = res.login_url;
      else setManualUrl(res.login_url);
    } catch (err) {
      tab?.close();
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cn("w-full sm:w-auto", className)}>
      <button
        type="button"
        onClick={enter}
        disabled={busy}
        aria-busy={busy || undefined}
        data-cta={`demo-login-${role}`}
        className={cn(linkButtonClass("primary", "lg", "w-full sm:w-auto"), "disabled:opacity-70")}
      >
        <LogIn className="size-5" aria-hidden />
        {busy ? "Открываем…" : label}
        {!busy && <ArrowUpRight className="size-5" aria-hidden />}
      </button>

      {manualUrl && (
        <p role="status" className="mt-3 text-sm">
          Браузер заблокировал новую вкладку.{" "}
          <a href={manualUrl} target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-4">
            Открыть демо-кабинет
          </a>
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}{" "}
          <a
            href={WHATSAPP_DEMO_FALLBACK_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold underline underline-offset-4"
          >
            Показать демо в WhatsApp
          </a>
        </p>
      )}
    </div>
  );
}
