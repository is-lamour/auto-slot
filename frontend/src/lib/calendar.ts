/* Ссылка «добавить в Google Календарь»: обычный https-адрес с параметрами, без скачивания файла.
   Время передаём в UTC (YYYYMMDDTHHMMSSZ) — Google сам покажет его в поясе пользователя. */

export interface GoogleCalendarEvent {
  title: string;
  startIso: string;
  endIso: string;
  location: string;
  description?: string;
}

const toGoogleUtc = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

export function googleCalendarUrl(e: GoogleCalendarEvent): string {
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: e.title,
    dates: `${toGoogleUtc(e.startIso)}/${toGoogleUtc(e.endIso)}`,
    location: e.location,
  });
  if (e.description) params.set("details", e.description);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
