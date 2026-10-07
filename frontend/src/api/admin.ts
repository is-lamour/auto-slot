import { clearToken, getToken } from "@/lib/adminSession";
import type {
  AccessToken,
  AdminBay,
  AdminBooking,
  AdminOrganization,
  AdminOrganizationFull,
  AdminSchedule,
  AdminService,
  BayInput,
  BookingStatus,
  DaySchedule,
  ExceptionInput,
  ISODate,
  OrganizationPatch,
  QuickBookingCreate,
  ScheduleException,
  ServiceInput,
} from "@/types";
import { ApiError, request } from "./client";

/** Запрос с Bearer-токеном. 401 = токен истёк или отозван: сбрасываем сессию,
 *  а AdminLayout по этому сигналу отправляет на страницу входа. */
async function adminRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  try {
    return await request<T>(path, {
      ...init,
      headers: { ...init.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) clearToken();
    throw err;
  }
}

export const verifyMagicLink = (token: string) =>
  request<AccessToken>("/admin/auth/verify-magic-link", { method: "POST", body: JSON.stringify({ token }) });

export const getMe = () => adminRequest<AdminOrganization>("/admin/auth/me");

export const listBookings = (from: ISODate, to: ISODate, statuses?: BookingStatus[]) =>
  adminRequest<AdminBooking[]>(
    `/admin/bookings?from_date=${from}&to_date=${to}${(statuses ?? []).map((s) => `&status=${s}`).join("")}`,
  );

export const updateBookingStatus = (id: string, status: BookingStatus) =>
  adminRequest<AdminBooking>(`/admin/bookings/${encodeURIComponent(id)}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });

export const createQuickBooking = (payload: QuickBookingCreate) =>
  adminRequest<AdminBooking>("/admin/bookings/quick", { method: "POST", body: JSON.stringify(payload) });

export const listBays = () => adminRequest<AdminBay[]>("/admin/work-bays");

export const listServices = () => adminRequest<AdminService[]>("/admin/services");

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export const createService = (p: ServiceInput) => adminRequest<AdminService>("/admin/services", json("POST", p));
export const updateService = (id: string, p: Partial<ServiceInput>) =>
  adminRequest<AdminService>(`/admin/services/${encodeURIComponent(id)}`, json("PATCH", p));

export const createBay = (p: { name: string }) => adminRequest<AdminBay>("/admin/work-bays", json("POST", p));
export const updateBay = (id: string, p: BayInput) =>
  adminRequest<AdminBay>(`/admin/work-bays/${encodeURIComponent(id)}`, json("PATCH", p));

export const getSchedule = () => adminRequest<AdminSchedule>("/admin/schedule");
export const saveSchedule = (days: DaySchedule[]) => adminRequest<AdminSchedule>("/admin/schedule", json("PUT", { days }));
export const createException = (p: ExceptionInput) =>
  adminRequest<ScheduleException>("/admin/schedule/exceptions", json("POST", p));
export const deleteException = (id: string) =>
  adminRequest<void>(`/admin/schedule/exceptions/${encodeURIComponent(id)}`, { method: "DELETE" });

export const getOrganization = () => adminRequest<AdminOrganizationFull>("/admin/organization");
export const updateOrganization = (p: OrganizationPatch) =>
  adminRequest<AdminOrganizationFull>("/admin/organization", json("PATCH", p));
