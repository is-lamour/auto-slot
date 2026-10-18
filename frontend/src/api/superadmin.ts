import type {
  InviteCreated,
  ResetPasswordLink,
  SuperadminAccounts,
  SuperadminAccountsFilter,
  SuperadminBindLinks,
  SuperadminInviteLink,
  SuperadminCompany,
  SuperadminCompanyDetail,
  SuperadminCompanyInput,
  SuperadminCompanyPatch,
  SuperadminLoginLink,
  SuperadminOrgCreated,
  SuperadminOrgDeletionImpact,
  SuperadminOrgInput,
  SuperadminOrgLinks,
  SuperadminOrgListItem,
  SuperadminOrgPatch,
  SuperadminOrgUpdated,
  SuperadminOwnerInviteInput,
  TeamUser,
} from "@/types";
import { ApiError, request } from "./client";

/* Вход — по httpOnly-cookie: её ставит POST /superadmin/auth/login, а браузер сам прикладывает
   к запросам на свой же origin. Ключ в JS не хранится и в заголовки не попадает. */

/** Событие «сессия кончилась»: страница суперадмина по нему уводит на /superadmin/login. */
export const SUPERADMIN_UNAUTHORIZED = "autoslot:superadmin:unauthorized";

async function authed<T>(path: string, init?: RequestInit): Promise<T> {
  try {
    return await request<T>(`/superadmin${path}`, init);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) window.dispatchEvent(new Event(SUPERADMIN_UNAUTHORIZED));
    throw err;
  }
}

const orgPath = (slug: string) => `/organizations/${encodeURIComponent(slug)}`;

/** Меняет ключ на cookie-сессию. 401 — неверный ключ, 404 — суперадминка выключена на сервере. */
export const login = (key: string) =>
  request<void>("/superadmin/auth/login", { method: "POST", body: JSON.stringify({ key }) });

/** Есть ли действующая сессия: резолвится — есть, 401 — нет. */
export const checkSession = () => request<void>("/superadmin/auth/session");

export const logout = () => request<void>("/superadmin/auth/logout", { method: "POST" });

export const listOrganizations = () => authed<SuperadminOrgListItem[]>("/organizations");

export const createOrganization = (payload: SuperadminOrgInput) =>
  authed<SuperadminOrgCreated>("/organizations", { method: "POST", body: JSON.stringify(payload) });

/** Правка СТО по id (а не по slug: slug сам может меняться). */
export const updateOrganization = (id: string, patch: SuperadminOrgPatch) =>
  authed<SuperadminOrgUpdated>(`/organizations/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) });

/** Что исчезнет вместе с СТО: записи (в том числе предстоящие), сотрудники, приглашения. */
export const getOrgDeletionImpact = (id: string) =>
  authed<SuperadminOrgDeletionImpact>(`/organizations/${encodeURIComponent(id)}/deletion-impact`);

/** Жёсткое удаление СТО со всеми данными. Необратимо. */
export const deleteOrganization = (id: string) =>
  authed<void>(`/organizations/${encodeURIComponent(id)}`, { method: "DELETE" });

export const getOrganizationLinks = (slug: string) => authed<SuperadminOrgLinks>(`${orgPath(slug)}/links`);

/** Выпускает новую ссылку привязки бота (7 дней); прежняя перестаёт работать. Открытый токен — только в ответе. */
export const issueBindLink = (orgId: string) =>
  authed<SuperadminBindLinks>(`/organizations/${encodeURIComponent(orgId)}/bind-token`, { method: "POST" });

export const createLoginLink = (slug: string) =>
  authed<SuperadminLoginLink>(`${orgPath(slug)}/login-link`, { method: "POST" });

export const listCompanies = () => authed<SuperadminCompany[]>("/companies");

export const createCompany = (payload: SuperadminCompanyInput) =>
  authed<SuperadminCompany>("/companies", { method: "POST", body: JSON.stringify(payload) });

export const updateCompany = (id: string, patch: SuperadminCompanyPatch) =>
  authed<SuperadminCompany>(`/companies/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) });

/** Удаление сети без филиалов (409 company_has_branches, пока филиалы есть) вместе с её владельцами. */
export const deleteCompany = (id: string) => authed<void>(`/companies/${encodeURIComponent(id)}`, { method: "DELETE" });

export const getCompanyDetail = (id: string) => authed<SuperadminCompanyDetail>(`/companies/${encodeURIComponent(id)}`);

/** Ссылка-приглашение владельца: всей сети (company_id) или одного СТО (organization_id). Показывается один раз. */
export const createOwnerInvite = (payload: SuperadminOwnerInviteInput) =>
  authed<InviteCreated>("/invites", { method: "POST", body: JSON.stringify(payload) });

export const revokeInvite = (id: string) => authed<void>(`/invites/${encodeURIComponent(id)}`, { method: "DELETE" });

export const setUserActive = (id: string, is_active: boolean) =>
  authed<TeamUser>(`/users/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ is_active }) });

/** Одноразовая ссылка входа в кабинет владельца сети (режим поддержки: сессия живёт только во вкладке). */
export const loginAsOwner = (companyId: string, userId?: string) =>
  authed<SuperadminLoginLink>(`/companies/${encodeURIComponent(companyId)}/login-as-owner`, {
    method: "POST",
    ...(userId ? { body: JSON.stringify({ user_id: userId }) } : {}),
  });

/** Повторно показать ссылку живого приглашения суперадмина (409 — сменился секрет, перевыпустите). */
export const getInviteLink = (id: string) => authed<SuperadminInviteLink>(`/invites/${encodeURIComponent(id)}/link`);

export const reissueInvite = (id: string) =>
  authed<InviteCreated>(`/invites/${encodeURIComponent(id)}/reissue`, { method: "POST" });

/** «Вернуть доступ»: ссылка, по которой существующий владелец/сотрудник задаст новый пароль. */
export const createResetInvite = (userId: string) =>
  authed<InviteCreated>(`/users/${encodeURIComponent(userId)}/reset-invite`, { method: "POST" });

/* ── Пользователи и доступы ── */

/** Все аккаунты и неиспользованные приглашения. С фильтром по активности приглашения не возвращаются. */
export const listAccounts = (filter: SuperadminAccountsFilter = {}) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filter)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  const query = params.toString();
  return authed<SuperadminAccounts>(`/users${query ? `?${query}` : ""}`);
};

/** Одноразовая ссылка сброса пароля (24 часа). 409 — пользователь отключён. */
export const createResetPasswordLink = (userId: string) =>
  authed<ResetPasswordLink>(`/users/${encodeURIComponent(userId)}/reset-password-link`, { method: "POST" });

/** Задать пароль вручную: прежние сессии и ссылка сброса пароля гаснут. 422 — короче 8 символов или длиннее 72 байт. */
export const setUserPassword = (userId: string, newPassword: string) =>
  authed<void>(`/users/${encodeURIComponent(userId)}/set-password`, {
    method: "POST",
    body: JSON.stringify({ new_password: newPassword }),
  });

/** Одноразовая ссылка входа в кабинет пользователя любой роли (режим поддержки, сессия только во вкладке). 409 — отключён. */
export const createUserLoginLink = (userId: string) =>
  authed<SuperadminLoginLink>(`/users/${encodeURIComponent(userId)}/login-link`, { method: "POST" });

/** Принудительно разлогинить: все выданные сессии и ссылки входа пользователя перестают работать. */
export const revokeUserSessions = (userId: string) =>
  authed<void>(`/users/${encodeURIComponent(userId)}/revoke-sessions`, { method: "POST" });

/** Сбросить привязку Telegram: пользователь привяжет свой аккаунт заново из профиля. */
export const unlinkUserTelegram = (userId: string) =>
  authed<void>(`/users/${encodeURIComponent(userId)}/telegram`, { method: "DELETE" });

/** Удалить аккаунт навсегда (в том числе владельца). Записи клиентов остаются. */
export const deleteUser = (userId: string) => authed<void>(`/users/${encodeURIComponent(userId)}`, { method: "DELETE" });
