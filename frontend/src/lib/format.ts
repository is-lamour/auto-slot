import { formatMoney } from "@/lib/currency";
import { COUNTRIES } from "@/lib/phone";

/** Цена в валюте СТО (currency — код ISO из настроек организации; по умолчанию тенге). */
export const formatPrice = (amount: number, currency?: string | null) => formatMoney(amount, currency);

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h && m) return `${h} ч ${m} мин`;
  if (h) return `${h} ч`;
  return `${m} мин`;
}

/** "+77011234567" → "+7 701 123 45 67"; страны региона — по группам из lib/phone, остальные как есть. */
export function formatPhoneDisplay(e164: string): string {
  const digits = e164.replace(/^\+/, "");
  if (!e164.startsWith("+") || !/^\d+$/.test(digits)) return e164;
  for (const c of COUNTRIES) {
    if (!c.code || c.national === null || !digits.startsWith(c.code) || digits.length !== c.code.length + c.national) continue;
    const national = digits.slice(c.code.length);
    const parts: string[] = [];
    let pos = 0;
    for (const g of c.groups) {
      parts.push(national.slice(pos, pos + g));
      pos += g;
    }
    return `+${c.code} ${parts.join(" ")}`;
  }
  return e164;
}
