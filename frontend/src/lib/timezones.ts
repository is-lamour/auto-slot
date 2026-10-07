/* Часовые пояса, доступные в настройках СТО. Список должен совпадать с ALLOWED_TIMEZONES на backend
   (backend/app/schemas/admin_config.py): всё остальное он отклонит с 422. */
export const TIMEZONES = [
  { value: "Asia/Almaty", label: "Алматы — UTC+5" },
  { value: "Asia/Qyzylorda", label: "Кызылорда — UTC+5" },
  { value: "Asia/Aqtau", label: "Актау — UTC+5" },
  { value: "Asia/Aqtobe", label: "Актобе — UTC+5" },
  { value: "Asia/Atyrau", label: "Атырау — UTC+5" },
  { value: "Asia/Oral", label: "Уральск — UTC+5" },
  { value: "Asia/Tashkent", label: "Ташкент (Узбекистан) — UTC+5" },
  { value: "Asia/Bishkek", label: "Бишкек (Кыргызстан) — UTC+6" },
] as const;
