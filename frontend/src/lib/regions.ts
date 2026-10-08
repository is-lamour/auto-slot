import type { CurrencyCode } from "@/lib/currency";
import type { CountryId } from "@/lib/phone";
import { DEFAULT_TIMEZONE } from "@/lib/timezones";

/* Валюта и часовой пояс по умолчанию для страны телефона (зеркало _BY_PHONE_CODE в backend/app/core/regions.py).
   +7 — Казахстан и Россия под одним кодом: по умолчанию Казахстан, для России валюту выбирают вручную.
   У Молдовы валюта есть, а пояса в списке нет (в Кишинёве летнее время) — подставляется пояс по умолчанию. */
const REGIONS: Record<Exclude<CountryId, "other">, { currency: CurrencyCode; timezone: string }> = {
  kz: { currency: "KZT", timezone: "Asia/Almaty" },
  kg: { currency: "KGS", timezone: "Asia/Bishkek" },
  uz: { currency: "UZS", timezone: "Asia/Tashkent" },
  by: { currency: "BYN", timezone: "Europe/Minsk" },
  tj: { currency: "TJS", timezone: "Asia/Dushanbe" },
  az: { currency: "AZN", timezone: "Asia/Baku" },
  ge: { currency: "GEL", timezone: "Asia/Tbilisi" },
  am: { currency: "AMD", timezone: "Asia/Yerevan" },
  md: { currency: "MDL", timezone: DEFAULT_TIMEZONE },
  tm: { currency: "TMT", timezone: "Asia/Ashgabat" },
};

export function regionForCountry(country: CountryId): { currency: CurrencyCode; timezone: string } {
  return country === "other" ? { currency: "KZT", timezone: DEFAULT_TIMEZONE } : REGIONS[country];
}
