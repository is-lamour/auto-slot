export const formatPrice = (tenge: number) => `${tenge.toLocaleString("ru-RU")}\u00A0₸`;

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h && m) return `${h}\u00A0ч ${m}\u00A0мин`;
  if (h) return `${h}\u00A0ч`;
  return `${m}\u00A0мин`;
}

/** "+77011234567" → "+7 701 123 45 67" */
export function formatPhoneDisplay(e164: string): string {
  const m = /^\+7(\d{3})(\d{3})(\d{2})(\d{2})$/.exec(e164);
  return m ? `+7 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : e164;
}
