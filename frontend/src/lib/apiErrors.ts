import type { ApiError } from "@/api/client";
import { currentLanguage, translate } from "@/i18n";
import type { Language } from "@/lib/language";

/* Тексты ошибок, которые api/client.ts создаёт сам (на русском): сеть, валидация, ответ без detail.
   Ошибки сервера переводим по машинному коду (словарь client.apiErrors): русский detail выводится
   только как запасной вариант, когда код неизвестен. */
const GENERIC_DETAIL = "Что-то пошло не так. Повторите попытку";

// Коды, у которых сервер дописывает в detail телефон СТО: в переведённый текст его возвращаем
const PHONE_CODES = new Set(["org_daily_limit", "online_booking_unavailable"]);
const PHONE_IN_DETAIL = /\+?\d[\d\s()-]{5,}\d/;

export function localizeApiError(err: ApiError, lang: Language = currentLanguage()): string {
  if (err.code === "network") return translate("errors.network", {}, lang);
  if (err.code === "validation") return translate("errors.validation", {}, lang);
  if (err.message === GENERIC_DETAIL) return translate("errors.generic", {}, lang);

  const key = `client:apiErrors.${err.code}`;
  const known = translate(key, { defaultValue: "" }, lang);
  if (!known) return err.message;

  const phone = PHONE_CODES.has(err.code) ? PHONE_IN_DETAIL.exec(err.message)?.[0] : undefined;
  return phone ? `${known}: ${phone}` : known;
}
