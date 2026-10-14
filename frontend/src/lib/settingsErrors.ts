import { getTa } from "@/lib/adminStrings";

/* Ошибки формы «Настройки СТО»: к какому полю и блоку относится ответ сервера и как назвать их в сообщении.
   Ключи SERVER_FIELD — имена полей в API (backend/app/schemas/admin_config.py), значения — поля формы. */

export type SettingsField =
  | "name" | "phone" | "address" | "city" | "timezone" | "currency"
  | "extraPhone" | "whatsapp" | "instagram" | "website"
  | "timeout"
  | "brand" | "logo" | "banner";

type Block = "profile" | "contacts" | "booking" | "look" | "other";

/* Подписи берутся при вызове, а не при загрузке модуля: язык интерфейса может смениться. */
const blockTitle = (): Record<Block, string> => {
  const t = getTa().settings;
  return { profile: t.profile, contacts: t.contacts, booking: t.booking, look: t.look, other: t.fields.other };
};
const BLOCK_ORDER: Block[] = ["profile", "contacts", "booking", "look", "other"];

const fieldMeta = (): Record<SettingsField, { block: Block; label: string }> => {
  const t = getTa().settings;
  return {
  name: { block: "profile", label: t.name },
  phone: { block: "profile", label: t.phone },
  address: { block: "profile", label: t.address },
  city: { block: "profile", label: t.city },
  timezone: { block: "profile", label: t.timezone },
  currency: { block: "profile", label: t.currency },
  extraPhone: { block: "contacts", label: t.extraPhone },
  whatsapp: { block: "contacts", label: t.whatsapp },
  instagram: { block: "contacts", label: t.instagram },
  website: { block: "contacts", label: t.website },
  timeout: { block: "booking", label: t.pendingMinutes },
  brand: { block: "look", label: t.brand },
  logo: { block: "look", label: t.logo },
  banner: { block: "look", label: t.banner },
  };
};

export const SERVER_FIELD: Record<string, SettingsField> = {
  name: "name",
  phone: "phone",
  address: "address",
  city: "city",
  timezone: "timezone",
  currency: "currency",
  extra_phone: "extraPhone",
  whatsapp: "whatsapp",
  instagram: "instagram",
  website: "website",
  pending_timeout_minutes: "timeout",
  brand: "brand",
  logo_url: "logo",
  banner_url: "banner",
};

/** Поля API, для которых в форме нет собственного поля ввода: ошибку можно показать только в сообщении. */
const serverOnly = (): Record<string, { block: Block; label: string }> => {
  const t = getTa().settings;
  return {
    auto_confirm: { block: "booking", label: t.autoConfirm },
    pending_timeout_action: { block: "booking", label: t.pendingAction },
    slot_step_minutes: { block: "booking", label: t.fields.slotStep },
    min_lead_minutes: { block: "booking", label: t.fields.minLead },
    radius: { block: "look", label: t.radius },
  };
};

export interface SplitErrors {
  /** Ошибки, которые рисуются под полем формы */
  fields: Partial<Record<SettingsField, string>>;
  /** Ошибки по полям без собственного ввода и по неизвестным полям: показываются только в сообщении */
  detached: { block: Block; label: string; message: string }[];
}

export function splitServerErrors(fieldErrors: Record<string, string>): SplitErrors {
  const out: SplitErrors = { fields: {}, detached: [] };
  const only = serverOnly();
  for (const [key, message] of Object.entries(fieldErrors)) {
    const field = SERVER_FIELD[key];
    if (field) out.fields[field] = message;
    else out.detached.push({ ...(only[key] ?? { block: "other" as const, label: key }), message });
  }
  return out;
}

/** «Не сохранено. Проверьте: Профиль (Телефон, Адрес); Контакты (WhatsApp)» — блоки в порядке страницы. */
export function summarizeErrors(fields: Partial<Record<SettingsField, string>>, detached: SplitErrors["detached"] = []): string {
  const meta = fieldMeta();
  const titles = blockTitle();
  const byBlock = new Map<Block, string[]>();
  const add = (block: Block, text: string) => byBlock.set(block, [...(byBlock.get(block) ?? []), text]);
  for (const f of Object.keys(fields) as SettingsField[]) add(meta[f].block, meta[f].label);
  for (const d of detached) add(d.block, `${d.label}: ${d.message}`);
  const parts = BLOCK_ORDER.filter((b) => byBlock.has(b)).map((b) => `${titles[b]} (${byBlock.get(b)!.join(", ")})`);
  return `${getTa().settings.notSaved} ${parts.join("; ")}`;
}
