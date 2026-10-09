import { ApiError } from "@/api/client";

export const API_DISABLED = "Вход суперадмина выключен: на сервере не задан SUPERADMIN_API_KEY";

/** Технические тексты 5xx, которые человеку ничего не говорят (свои сообщения сервера оставляем как есть) */
const TECHNICAL_5XX = new Set(["Internal Server Error", "Bad Gateway", "Service Unavailable", "Gateway Timeout"]);
const GENERIC_FALLBACK = "Что-то пошло не так. Повторите попытку";

/** Понятное сообщение по ошибке API вместо технического кода. «Not Found» — суперадминка выключена
    (иначе 404 несёт своё сообщение). Свои тексты сервера (409, 422 и т. п.) показываем как есть. */
export function describeError(err: unknown): string {
  if (!(err instanceof ApiError)) return "Что-то пошло не так. Повторите попытку";
  if (err.status === 401) return "Сессия закончилась. Войдите заново";
  if (err.status === 404 && err.message === "Not Found") return API_DISABLED;
  if (err.status === 429) return `Слишком много попыток. Повторите через ${err.retryAfter ?? 60} с`;
  if (err.status >= 500 && (TECHNICAL_5XX.has(err.message) || err.message === GENERIC_FALLBACK))
    return "Сервер временно недоступен. Повторите через минуту";
  return err.message;
}
