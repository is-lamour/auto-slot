/* Ссылки на контакты СТО. Значения приходят уже нормализованными с backend, но в href попадают только
   безопасные схемы: https/tel, ничего другого (защита от javascript: и подобного из «старых» данных). */

import { currentLanguage, translate } from "@/i18n";
import type { Language } from "@/lib/language";

export interface ContactFields {
  phone: string;
  extra_phone?: string | null;
  whatsapp?: string | null;
  instagram?: string | null;
  website?: string | null;
}

export interface ContactLink {
  id: "call" | "extra_phone" | "whatsapp" | "instagram" | "website";
  label: string;
  href: string;
}

const isHttpUrl = (v: string) => /^https?:\/\/[^\s"'<>]+$/i.test(v);

export function contactLinks(org: ContactFields, orgName: string, lang: Language = currentLanguage()): ContactLink[] {
  const label = (key: string, options: Record<string, unknown> = {}) => translate(`contacts.${key}`, options, lang);
  const links: ContactLink[] = [{ id: "call", label: label("call", { org: orgName }), href: `tel:${org.phone}` }];
  if (org.extra_phone && /^\+?\d{8,15}$/.test(org.extra_phone)) {
    links.push({ id: "extra_phone", label: label("extraPhone"), href: `tel:${org.extra_phone}` });
  }
  if (org.whatsapp && /^\d{8,15}$/.test(org.whatsapp)) {
    links.push({ id: "whatsapp", label: label("whatsapp"), href: `https://wa.me/${org.whatsapp}` });
  }
  if (org.instagram && /^[A-Za-z0-9._]{1,30}$/.test(org.instagram)) {
    links.push({ id: "instagram", label: label("instagram"), href: `https://www.instagram.com/${org.instagram}/` });
  }
  if (org.website && isHttpUrl(org.website)) {
    links.push({ id: "website", label: label("website"), href: org.website });
  }
  return links;
}
