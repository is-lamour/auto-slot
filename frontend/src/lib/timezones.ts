/* Часовые пояса, доступные в настройках СТО. Список должен совпадать с ALLOWED_TIMEZONES на backend
   (backend/app/core/regions.py): всё остальное он отклонит с 422. Весь Казахстан — единый UTC+5.
   Без поясов с переходом на летнее время: график хранится в местных часах, а записи в UTC. */
export const TIMEZONES = [
  { value: "Europe/Moscow", label: "Москва — UTC+3", offset: 3 },
  { value: "Europe/Minsk", label: "Минск — UTC+3", offset: 3 },
  { value: "Asia/Baku", label: "Баку — UTC+4", offset: 4 },
  { value: "Asia/Tbilisi", label: "Тбилиси — UTC+4", offset: 4 },
  { value: "Asia/Yerevan", label: "Ереван — UTC+4", offset: 4 },
  { value: "Asia/Almaty", label: "Казахстан — UTC+5", offset: 5 },
  { value: "Asia/Tashkent", label: "Ташкент — UTC+5", offset: 5 },
  { value: "Asia/Dushanbe", label: "Душанбе — UTC+5", offset: 5 },
  { value: "Asia/Ashgabat", label: "Ашхабад — UTC+5", offset: 5 },
  { value: "Asia/Bishkek", label: "Бишкек — UTC+6", offset: 6 },
] as const;

export const DEFAULT_TIMEZONE = "Asia/Almaty";

/** Для <optgroup>: пояса, сгруппированные по смещению от UTC. */
export const TIMEZONE_GROUPS = [3, 4, 5, 6].map((offset) => ({
  label: `UTC+${offset}`,
  zones: TIMEZONES.filter((z) => z.offset === offset),
}));
