import type { ApiError } from "@/api/client";
import { currentLanguage, translate } from "@/i18n";
import type { Language } from "@/lib/language";

/* Тексты ошибок, которые api/client.ts создаёт сам (на русском): сеть, валидация, ответ без detail.
   В казахском интерфейсе показываем их перевод, остальное — как пришло с сервера (detail не переводим). */
const GENERIC_DETAIL = "Что-то пошло не так. Повторите попытку";

export function localizeApiError(err: ApiError, lang: Language = currentLanguage()): string {
  if (err.code === "network") return translate("errors.network", {}, lang);
  if (err.code === "validation") return translate("errors.validation", {}, lang);
  if (err.message === GENERIC_DETAIL) return translate("errors.generic", {}, lang);
  return err.message;
}
