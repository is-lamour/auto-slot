/* Телефон вводится без кода страны: «+7» — постоянный префикс поля, пользователь вводит 10 цифр. */

/** Достаёт до 10 цифр. Понимает вставку «8 701…», «+7 701…», «7701…».
 *
 *  previous — уже введённые цифры. Нужны, чтобы отличить вставку «77011234567» (срезаем код страны)
 *  от случайного лишнего нажатия на полном номере «7011234567» + «8» (лишнюю цифру просто игнорируем,
 *  а не сдвигаем весь номер). */
export function sanitizeLocalPhone(raw: string, previous = ""): string {
  let digits = raw.replace(/\D/g, "");
  const looksLikePasteWithCode =
    digits.length === 11 && (digits[0] === "8" || raw.trim().startsWith("+") || (digits[0] === "7" && previous.length < 10));
  if (looksLikePasteWithCode) digits = digits.slice(1);
  return digits.slice(0, 10);
}

/** "7011234567" → "701 123 45 67" (по мере набора). */
export function formatLocalPhone(digits: string): string {
  const parts = [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6, 8), digits.slice(8, 10)];
  return parts.filter(Boolean).join(" ");
}

export const isCompletePhone = (digits: string) => /^\d{10}$/.test(digits);

export const toE164 = (digits: string) => `+7${digits}`;
