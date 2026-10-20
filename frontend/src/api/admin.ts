import { clearToken, getBranch, getToken, setBranch } from "@/lib/adminSession";
import type { Language } from "@/lib/language";
import type {
  AccessToken,
  AdminBay,
  AdminBooking,
  AdminMe,
  AdminOrganizationFull,
  AdminSchedule,
  AdminService,
  BayInput,
  BookingStatus,
  DaySchedule,
  ExceptionInput,
  ForgotPasswordResponse,
  InviteAcceptInput,
  InviteCreated,
  InviteLink,
  InvitePreview,
  ISODate,
  MagicLinkPreview,
  OrganizationPatch,
  PasswordResetPreview,
  QuickBookingCreate,
  ResetPasswordLink,
  ScheduleException,
  ServiceInput,
  TeamInviteInput,
  TeamResponse,
  TeamUser,
  TeamUserPatch,
  TelegramLink,
} from "@/types";
import { ApiError, request, requestFile } from "./client";

/** Запрос с Bearer-токеном и активным филиалом. 401 = токен истёк или отозван: сбрасываем сессию,
 *  а AdminLayout по этому сигналу отправляет на страницу входа. */
async function withAdminSession<R>(send: (init: RequestInit) => Promise<R>, init: RequestInit): Promise<R> {
  const token = getToken();
  const branch = getBranch();
  try {
    return await send({
      ...init,
      headers: {
        ...init.headers,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(branch ? { "X-Organization-Id": branch } : {}),
      },
    });
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) clearToken();
    // Выбранный филиал больше недоступен (отключён, вынесен из сети): сбрасываем выбор, откроется первый
    if (err instanceof ApiError && err.status === 403 && err.code === "forbidden_branch") setBranch(null);
    throw err;
  }
}

const adminRequest = <T>(path: string, init: RequestInit = {}) =>
  withAdminSession((i) => request<T>(path, i), init);

const adminFile = (path: string, init: RequestInit = {}) => withAdminSession((i) => requestFile(path, i), init);

export const verifyMagicLink = (token: string) =>
  request<AccessToken>("/admin/auth/verify-magic-link", { method: "POST", body: JSON.stringify({ token }) });

/** Кого впустит ссылка входа — токен не расходуется (страница входа предупреждает о замене текущей сессии). */
export const previewMagicLink = (token: string) =>
  request<MagicLinkPreview>("/admin/auth/preview-magic-link", { method: "POST", body: JSON.stringify({ token }) });

/** Вход сотрудника по телефону и паролю (E.164). 401 — неверная пара, 429 — слишком много попыток. */
export const loginWithPassword = (phone: string, password: string) =>
  request<AccessToken>("/admin/auth/login", { method: "POST", body: JSON.stringify({ phone, password }) });

export const previewInvite = (token: string) =>
  request<InvitePreview>("/invites/preview", { method: "POST", body: JSON.stringify({ token }) });

export const acceptInvite = (payload: InviteAcceptInput) =>
  request<AccessToken>("/invites/accept", { method: "POST", body: JSON.stringify(payload) });

export const getMe = () => adminRequest<AdminMe>("/admin/auth/me");

export const getTeam = () => adminRequest<TeamResponse>("/admin/team");
export const createTeamInvite = (p: TeamInviteInput) =>
  adminRequest<InviteCreated>("/admin/team/invites", { method: "POST", body: JSON.stringify(p) });
export const revokeTeamInvite = (id: string) =>
  adminRequest<void>(`/admin/team/invites/${encodeURIComponent(id)}`, { method: "DELETE" });
export const updateTeamUser = (id: string, patch: TeamUserPatch) =>
  adminRequest<TeamUser>(`/admin/team/users/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) });
export const setTeamUserActive = (id: string, is_active: boolean) => updateTeamUser(id, { is_active });
/** Повторно показать ссылку живого приглашения (409 — восстановить нельзя, нужно сгенерировать новую). */
export const getTeamInviteLink = (id: string) =>
  adminRequest<InviteLink>(`/admin/team/invites/${encodeURIComponent(id)}/link`);
/** Новая ссылка приглашения с новым сроком; прежняя перестаёт работать. */
export const reissueTeamInvite = (id: string) =>
  adminRequest<InviteCreated>(`/admin/team/invites/${encodeURIComponent(id)}/reissue`, { method: "POST" });
/** Одноразовая ссылка сброса пароля сотрудника (24 часа): владелец передаёт её лично. */
export const createTeamResetLink = (id: string) =>
  adminRequest<ResetPasswordLink>(`/admin/team/users/${encodeURIComponent(id)}/reset-password-link`, { method: "POST" });
/** Удалить сотрудника навсегда. Мягкий вариант — увольнение (is_active: false). */
export const deleteTeamUser = (id: string) =>
  adminRequest<void>(`/admin/team/users/${encodeURIComponent(id)}`, { method: "DELETE" });

/** Чей пароль задаст ссылка сброса — токен не расходуется. 404 — ссылка недействительна. */
export const previewPasswordReset = (token: string) =>
  request<PasswordResetPreview>("/admin/auth/reset-password/preview", { method: "POST", body: JSON.stringify({ token }) });
export const resetPassword = (token: string, password: string) =>
  request<void>("/admin/auth/reset-password", { method: "POST", body: JSON.stringify({ token, password }) });
/** «Забыли пароль?»: ответ одинаков для любого номера (наличие аккаунта не раскрывается). */
export const forgotPassword = (phone: string) =>
  request<ForgotPasswordResponse>("/admin/auth/forgot-password", { method: "POST", body: JSON.stringify({ phone }) });

/** Ссылка привязки Telegram к своему аккаунту (после неё /login в боте входит в кабинет). */
export const createTelegramLink = () => adminRequest<TelegramLink>("/admin/auth/telegram-link", { method: "POST" });
export const deleteTelegramLink = () => adminRequest<void>("/admin/auth/telegram-link", { method: "DELETE" });

export const listBookings = (from: ISODate, to: ISODate, statuses?: BookingStatus[]) =>
  adminRequest<AdminBooking[]>(
    `/admin/bookings?from_date=${from}&to_date=${to}${(statuses ?? []).map((s) => `&status=${s}`).join("")}`,
  );

export interface ExportBookingsOptions {
  /** Без статусов — все */
  statuses?: BookingStatus[];
  /** Язык заголовков и статусов в файле */
  lang?: Language;
}

/** Записи активного филиала за период (не длиннее 93 дней) — файл Excel. filename — имя от сервера. */
export function exportBookings(from: ISODate, to: ISODate, { statuses = [], lang = "ru" }: ExportBookingsOptions = {}) {
  const query = new URLSearchParams({ from_date: from, to_date: to, lang });
  for (const s of statuses) query.append("status", s);
  return adminFile(`/admin/bookings/export?${query}`);
}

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
