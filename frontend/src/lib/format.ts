export const formatPrice = (tenge: number) => `${tenge.toLocaleString("ru-RU")}\u00A0₸`;

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h && m) return `${h}\u00A0ч ${m}\u00A0мин`;
  if (h) return `${h}\u00A0ч`;
  return `${m}\u00A0мин`;
}

/** "+77011234567" → "+7 701 123 45 67"; +996 и +998 — по группам, остальные как есть. */
export function formatPhoneDisplay(e164: string): string {
  let m = /^\+7(\d{3})(\d{3})(\d{2})(\d{2})$/.exec(e164);
  if (m) return `+7 ${m[1]} ${m[2]} ${m[3]} ${m[4]}`;
  m = /^\+996(\d{3})(\d{3})(\d{3})$/.exec(e164);
  if (m) return `+996 ${m[1]} ${m[2]} ${m[3]}`;
  m = /^\+998(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(e164);
  if (m) return `+998 ${m[1]} ${m[2]} ${m[3]} ${m[4]}`;
  return e164;
}
