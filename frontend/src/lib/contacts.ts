/* Ссылки на контакты СТО. Значения приходят уже нормализованными с backend, но в href попадают только
   безопасные схемы: https/tel, ничего другого (защита от javascript: и подобного из «старых» данных). */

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

export function contactLinks(org: ContactFields, orgName: string): ContactLink[] {
  const links: ContactLink[] = [{ id: "call", label: `Позвонить в ${orgName}`, href: `tel:${org.phone}` }];
  if (org.extra_phone && /^\+?\d{8,15}$/.test(org.extra_phone)) {
    links.push({ id: "extra_phone", label: "Позвонить на дополнительный номер", href: `tel:${org.extra_phone}` });
  }
  if (org.whatsapp && /^\d{8,15}$/.test(org.whatsapp)) {
    links.push({ id: "whatsapp", label: "Написать в WhatsApp", href: `https://wa.me/${org.whatsapp}` });
  }
  if (org.instagram && /^[A-Za-z0-9._]{1,30}$/.test(org.instagram)) {
    links.push({ id: "instagram", label: "Instagram", href: `https://www.instagram.com/${org.instagram}/` });
  }
  if (org.website && isHttpUrl(org.website)) {
    links.push({ id: "website", label: "Сайт", href: org.website });
  }
  return links;
}
