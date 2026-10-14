import { ApiError } from "@/api/client";
import { translate } from "@/i18n";

export const API_DISABLED = "Вход суперадмина выключен: на сервере не задан SUPERADMIN_API_KEY";

/** Технические тексты 5xx, которые человеку ничего не говорят (свои сообщения сервера оставляем как есть) */
const TECHNICAL_5XX = new Set(["Internal Server Error", "Bad Gateway", "Service Unavailable", "Gateway Timeout"]);
const GENERIC_FALLBACK = "Что-то пошло не так. Повторите попытку";

/** Понятное сообщение по ошибке API вместо технического кода. «Not Found» — суперадминка выключена
    (иначе 404 несёт своё сообщение). Свои тексты сервера (409, 422 и т. п.) показываем как есть. */
export function describeError(err: unknown): string {
  const t = (key: "session" | "unavailable" | "generic") => translate(`errors.${key}`, { ns: "admin" });
  if (!(err instanceof ApiError)) return t("generic");
  if (err.status === 401) return t("session");
  if (err.status === 404 && err.message === "Not Found") return API_DISABLED;
  if (err.status === 429) return translate("errors.tooMany", { ns: "admin", s: err.retryAfter ?? 60 });
  if (err.status >= 500 && (TECHNICAL_5XX.has(err.message) || err.message === GENERIC_FALLBACK))
    return t("unavailable");
  return err.message;
}
