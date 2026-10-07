/* Часовые пояса, доступные в настройках СТО. Список должен совпадать с ALLOWED_TIMEZONES на backend
   (backend/app/schemas/admin_config.py): всё остальное он отклонит с 422. Весь Казахстан — единый UTC+5. */
export const TIMEZONES = [
  { value: "Asia/Almaty", label: "Казахстан — UTC+5" },
  { value: "Asia/Tashkent", label: "Ташкент (Узбекистан) — UTC+5" },
  { value: "Asia/Bishkek", label: "Бишкек (Кыргызстан) — UTC+6" },
  { value: "Europe/Moscow", label: "Москва, Минск — UTC+3" },
  { value: "Asia/Baku", label: "Баку, Тбилиси, Ереван — UTC+4" },
] as const;
