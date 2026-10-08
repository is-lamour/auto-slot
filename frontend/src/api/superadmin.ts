import type {
  SuperadminLoginLink,
  SuperadminOrgCreated,
  SuperadminOrgInput,
  SuperadminOrgLinks,
  SuperadminOrgListItem,
} from "@/types";
import { request } from "./client";

const auth = (key: string) => ({ Authorization: `Bearer ${key.trim()}` });
const orgPath = (slug: string) => `/superadmin/organizations/${encodeURIComponent(slug)}`;

export const listOrganizations = (key: string) =>
  request<SuperadminOrgListItem[]>("/superadmin/organizations", { headers: auth(key) });

export const createOrganization = (key: string, payload: SuperadminOrgInput) =>
  request<SuperadminOrgCreated>("/superadmin/organizations", {
    method: "POST",
    headers: auth(key),
    body: JSON.stringify(payload),
  });

export const getOrganizationLinks = (key: string, slug: string) =>
  request<SuperadminOrgLinks>(`${orgPath(slug)}/links`, { headers: auth(key) });

export const createLoginLink = (key: string, slug: string) =>
  request<SuperadminLoginLink>(`${orgPath(slug)}/login-link`, { method: "POST", headers: auth(key) });
