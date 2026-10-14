import { ArrowUpRight, LogIn } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "@/api/client";
import { demoLogin, type DemoRole } from "@/api/public";
import { translate } from "@/i18n";
import { cn } from "@/lib/cn";
import { linkButtonClass } from "./LinkButton";
import { WHATSAPP_DEMO_FALLBACK_URL } from "./config";

type ErrorKey = "demo.errorRate" | "demo.errorNetwork" | "demo.errorUnavailable" | "demo.errorGeneric";

const errorKey = (err: unknown): ErrorKey => {
  if (err instanceof ApiError) {
    if (err.status === 429) return "demo.errorRate";
    if (err.status === 0) return "demo.errorNetwork";
    if (err.status === 404 || err.status === 503) return "demo.errorUnavailable";
  }
  return "demo.errorGeneric";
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
  const { t } = useTranslation("landing");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorKey | null>(null);
  /** Браузер заблокировал новую вкладку: даём ссылку, которую можно нажать вручную */
  const [manualUrl, setManualUrl] = useState<string | null>(null);

  async function enter() {
    if (busy) return;
    setError(null);
    setManualUrl(null);
    const tab = window.open("", "_blank");
    if (tab) {
      tab.opener = null;
      tab.document.title = translate("demo.tabTitle", { ns: "landing" });
      tab.document.body.textContent = translate("demo.tabBody", { ns: "landing" });
    }
    setBusy(true);
    try {
      const res = await demoLogin(role);
      if (tab) tab.location.href = res.login_url;
      else setManualUrl(res.login_url);
    } catch (err) {
      tab?.close();
      setError(errorKey(err));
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
        {busy ? t("demo.busy") : label}
        {!busy && <ArrowUpRight className="size-5" aria-hidden />}
      </button>

      {manualUrl && (
        <p role="status" className="mt-3 text-sm">
          {t("demo.blocked")}{" "}
          <a href={manualUrl} target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-4">
            {t("demo.open")}
          </a>
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {t(error)}{" "}
          <a
            href={WHATSAPP_DEMO_FALLBACK_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold underline underline-offset-4"
          >
            {t("demo.whatsapp")}
          </a>
        </p>
      )}
    </div>
  );
}
