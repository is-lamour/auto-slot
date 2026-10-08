import { detectPlatform, navigation } from "./platform";

const toIcsUtc = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const escapeText = (s: string) => s.replace(/\\/g, "\\\\").replace(/[,;]/g, (c) => `\\${c}`).replace(/\n/g, "\\n");

export interface IcsEvent {
  id: string;
  title: string;
  startIso: string;
  endIso: string;
  location: string;
  description?: string;
}

/** Напоминание о записи: за 2 часа до начала. */
const REMINDER_TRIGGER = "-PT2H";

export function buildIcs(e: IcsEvent): string {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//AutoSlot//RU",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${e.id}@autoslot`,
    `DTSTAMP:${toIcsUtc(new Date().toISOString())}`,
    `DTSTART:${toIcsUtc(e.startIso)}`,
    `DTEND:${toIcsUtc(e.endIso)}`,
    `SUMMARY:${escapeText(e.title)}`,
    `LOCATION:${escapeText(e.location)}`,
    ...(e.description ? [`DESCRIPTION:${escapeText(e.description)}`] : []),
    "BEGIN:VALARM",
    `TRIGGER:${REMINDER_TRIGGER}`,
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeText(e.title)}`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
}

const ICS_TYPE = "text/calendar";

/** Скачивание файла: компьютер и запасной путь на Android. */
export function downloadIcs(e: IcsEvent, filename = "zapis-na-sto.ics") {
  const url = URL.createObjectURL(new Blob([buildIcs(e)], { type: `${ICS_TYPE};charset=utf-8` }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * «В календарь» одним нажатием.
 * Телефон: системный лист «Поделиться» с файлом .ics (iOS → «Календарь», Android → Google Календарь) — без
 * захода во вкладку загрузок. Нет Web Share API с файлами: iOS открывает .ics в той же вкладке (Safari сам
 * предлагает «Добавить в календарь»), Android скачивает файл. Компьютер: обычное скачивание.
 */
export async function addToCalendar(e: IcsEvent, filename = "zapis-na-sto.ics"): Promise<void> {
  const platform = detectPlatform();
  if (platform === "desktop") return downloadIcs(e, filename);

  try {
    const file = new File([buildIcs(e)], filename, { type: ICS_TYPE });
    if (typeof navigator.share === "function" && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: e.title });
      return;
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return; // водитель закрыл лист — не ошибка
    // другая ошибка Share API — идём запасным путём
  }

  if (platform === "ios") {
    const url = URL.createObjectURL(new Blob([buildIcs(e)], { type: `${ICS_TYPE};charset=utf-8` }));
    navigation.assign(url);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return;
  }
  downloadIcs(e, filename);
}
