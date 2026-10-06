/** Госномер РК: 123 ABC 02 (3 цифры, 2–3 буквы, 2 цифры региона). */
const KZ_PLATE = /^(\d{3})([A-ZА-Я]{2,3})(\d{2})$/;

export const normalizePlate = (raw: string) =>
  raw.toUpperCase().replace(/[^0-9A-ZА-Я]/g, "").slice(0, 10);

export function parsePlate(normalized: string): { number: string; letters: string; region: string } | null {
  const m = KZ_PLATE.exec(normalized);
  return m ? { number: m[1], letters: m[2], region: m[3] } : null;
}
