import type { BookingCreate, BookingCreated, BookingPublic, ISODate, OrganizationPublic, SlotsResponse } from "@/types";
import { request } from "./client";

export const getOrganization = (slug: string) =>
  request<OrganizationPublic>(`/public/${encodeURIComponent(slug)}`);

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

const inflight = new Map<string, Promise<string[]>>();

export function getSlots(slug: string, serviceId: string, date: ISODate): Promise<string[]> {
  const cached = peekSlots(slug, serviceId, date);
  if (cached) return Promise.resolve(cached);

  const k = key(slug, serviceId, date);
  const running = inflight.get(k);
  if (running) return running; // тот же запрос уже летит — не дублируем

  const promise = request<SlotsResponse>(
    `/public/${encodeURIComponent(slug)}/slots?date=${date}&service_id=${serviceId}`,
  )
    .then((res) => {
      cache.set(k, { at: Date.now(), slots: res.slots });
      return res.slots;
    })
    .finally(() => inflight.delete(k));
  inflight.set(k, promise);
  return promise;
}

export const clearSlotsCache = () => cache.clear();
