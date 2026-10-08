import type {
  SuperadminLoginLink,
  SuperadminOrgCreated,
  SuperadminOrgInput,
  SuperadminOrgLinks,
  SuperadminOrgListItem,
  SuperadminOrgPatch,
  SuperadminOrgUpdated,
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

export const getOrganizationLinks = (slug: string) => authed<SuperadminOrgLinks>(`${orgPath(slug)}/links`);

export const createLoginLink = (slug: string) =>
  authed<SuperadminLoginLink>(`${orgPath(slug)}/login-link`, { method: "POST" });
