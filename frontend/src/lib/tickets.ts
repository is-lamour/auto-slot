/* Талоны клиента на этом устройстве: «личный кабинет» без регистрации.
   Секрет из ссылки (token) хранится только у клиента; на backend лежит его хеш. */

export interface StoredTicket {
  token: string;
  start_time: string; // ISO с оффсетом СТО
  end_time: string;
  service_name: string;
}

const key = (slug: string) => `autoslot:tickets:${slug}`;

const read = (slug: string): StoredTicket[] => {
  try {
    const raw = localStorage.getItem(key(slug));
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? (list as StoredTicket[]).filter((x) => x && typeof x.token === "string") : [];
  } catch {
    return [];
  }
};

const write = (slug: string, list: StoredTicket[]) => {
  try {
    localStorage.setItem(key(slug), JSON.stringify(list));
  } catch {
    /* приватный режим — не критично: ссылка на талон всё равно есть на экране */
  }
};

export const saveTicket = (slug: string, ticket: StoredTicket) =>
  write(slug, [ticket, ...read(slug).filter((x) => x.token !== ticket.token)].slice(0, 10));

export const removeTicket = (slug: string, token: string) =>
  write(slug, read(slug).filter((x) => x.token !== token));

/** Ещё не закончившиеся записи, ближайшая первой. */
export const upcomingTickets = (slug: string, now: Date = new Date()): StoredTicket[] =>
  read(slug)
    .filter((x) => new Date(x.end_time).getTime() > now.getTime())
    .sort((a, b) => a.start_time.localeCompare(b.start_time));

export const ticketPath = (slug: string, token: string) =>
  `/b/${encodeURIComponent(slug)}/t/${encodeURIComponent(token)}`;

export const ticketUrl = (slug: string, token: string) => `${window.location.origin}${ticketPath(slug, token)}`;

/** Копирование с запасным путём: на http (dev с телефона) navigator.clipboard недоступен. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* упадём в запасной вариант */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;opacity:0;top:0;left:0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}
