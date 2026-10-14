import { currentLanguage, translate } from "@/i18n";
import type { Language } from "@/lib/language";

/* Часовые пояса, доступные в настройках СТО. Список должен совпадать с ALLOWED_TIMEZONES на backend
   (backend/app/core/regions.py): всё остальное он отклонит с 422. Весь Казахстан — единый UTC+5.
   Без поясов с переходом на летнее время: график хранится в местных часах, а записи в UTC. */
export const TIMEZONES = [
  { value: "Europe/Moscow", key: "moscow", label: "Москва — UTC+3", offset: 3 },
  { value: "Europe/Minsk", key: "minsk", label: "Минск — UTC+3", offset: 3 },
  { value: "Asia/Baku", key: "baku", label: "Баку — UTC+4", offset: 4 },
  { value: "Asia/Tbilisi", key: "tbilisi", label: "Тбилиси — UTC+4", offset: 4 },
  { value: "Asia/Yerevan", key: "yerevan", label: "Ереван — UTC+4", offset: 4 },
  { value: "Asia/Almaty", key: "kazakhstan", label: "Казахстан — UTC+5", offset: 5 },
  { value: "Asia/Tashkent", key: "tashkent", label: "Ташкент — UTC+5", offset: 5 },
  { value: "Asia/Dushanbe", key: "dushanbe", label: "Душанбе — UTC+5", offset: 5 },
  { value: "Asia/Ashgabat", key: "ashgabat", label: "Ашхабад — UTC+5", offset: 5 },
  { value: "Asia/Bishkek", key: "bishkek", label: "Бишкек — UTC+6", offset: 6 },
] as const;

export const DEFAULT_TIMEZONE = "Asia/Almaty";

/** Название пояса на языке интерфейса: «Мәскеу — UTC+3» (label — русское, для суперадминки). */
export function timezoneLabel(zone: (typeof TIMEZONES)[number], lang: Language = currentLanguage()): string {
  return `${translate(`timezones.${zone.key}`, { ns: "admin" }, lang)} — UTC+${zone.offset}`;
}

/** Для <optgroup>: пояса, сгруппированные по смещению от UTC. */
export const TIMEZONE_GROUPS = [3, 4, 5, 6].map((offset) => ({
  label: `UTC+${offset}`,
  zones: TIMEZONES.filter((z) => z.offset === offset),
}));
