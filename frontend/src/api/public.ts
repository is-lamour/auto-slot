import type {
  BookingCreate,
  BookingCreated,
  BookingPublic,
  CompanyPublic,
  ISODate,
  OrganizationPublic,
  SlotsRangeResponse,
} from "@/types";
import { request } from "./client";

export const getOrganization = (slug: string) =>
  request<OrganizationPublic>(`/public/${encodeURIComponent(slug)}`);

/** Витрина сети по её slug (404 — такой сети нет или в ней нет действующих филиалов). */
export const getCompany = (slug: string) => request<CompanyPublic>(`/public-companies/${encodeURIComponent(slug)}`);

export type DemoRole = "master" | "owner";

/** Лендинг: одноразовая ссылка входа в демо-кабинет мастера или владельца (относительный путь /admin/auth?token=…). */
export const demoLogin = (role: DemoRole) =>
  request<{ login_url: string; expires_in_minutes: number }>("/public/demo-login", {
    method: "POST",
    body: JSON.stringify({ role }),
  });

export const createBooking = (slug: string, payload: BookingCreate) =>
  request<BookingCreated>(`/public/${encodeURIComponent(slug)}/book`, {
    method: "POST",
    body: JSON.stringify(payload),
  });

export const getTicket = (slug: string, token: string) =>
  request<BookingPublic>(`/public/${encodeURIComponent(slug)}/bookings/${encodeURIComponent(token)}`);

export const cancelTicket = (slug: string, token: string) =>
  request<BookingPublic>(`/public/${encodeURIComponent(slug)}/bookings/${encodeURIComponent(token)}/cancel`, {
    method: "POST",
  });

/* Слоты кэшируем на минуту: возврат «назад–вперёд» между шагами и услугами
   не должен жечь лимит запросов (на backend — 60/мин с одного IP). */
const TTL_MS = 60_000;
/** Сколько дней подряд backend отдаёт одним запросом /slots/range */
export const SLOTS_RANGE_MAX = 7;
const cache = new Map<string, { at: number; slots: string[] }>();
const key = (slug: string, serviceId: string, date: ISODate) => `${slug}|${serviceId}|${date}`;

export function peekSlots(slug: string, serviceId: string, date: ISODate): string[] | undefined {
  const hit = cache.get(key(slug, serviceId, date));
  return hit && Date.now() - hit.at < TTL_MS ? hit.slots : undefined;
}

export function invalidateSlots(slug: string, serviceId: string, date?: ISODate) {
  if (date) cache.delete(key(slug, serviceId, date));
  else for (const k of cache.keys()) if (k.startsWith(`${slug}|${serviceId}|`)) cache.delete(k);
}

const inflight = new Map<string, Promise<Record<ISODate, string[]>>>();

/** Свободное время на days дней подряд, начиная с from, — одним запросом. Ответ раскладывается в кэш по дням. */
export function getSlotsRange(slug: string, serviceId: string, from: ISODate, days: number): Promise<Record<ISODate, string[]>> {
  const k = `${key(slug, serviceId, from)}|${days}`;
  const running = inflight.get(k);
  if (running) return running; // тот же запрос уже летит — не дублируем

  const promise = request<SlotsRangeResponse>(
    `/public/${encodeURIComponent(slug)}/slots/range?from=${from}&days=${days}&service_id=${serviceId}`,
  )
    .then((res) => {
      const at = Date.now();
      const byDate: Record<ISODate, string[]> = {};
      for (const day of res.days) {
        cache.set(key(slug, serviceId, day.date), { at, slots: day.slots });
        byDate[day.date] = day.slots;
      }
      return byDate;
    })
    .finally(() => inflight.delete(k));
  inflight.set(k, promise);
  return promise;
}

export const clearSlotsCache = () => cache.clear();

/** Несекретные настройки сервера. telegram_bot_username — для кнопки «Открыть Telegram-бота» на входе мастера. */
export const getPublicConfig = () => request<{ telegram_bot_username: string | null }>("/public-config");
