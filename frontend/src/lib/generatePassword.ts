/* Генератор пароля для ручной установки суперадмином. Алфавит без похожих знаков (0/O, 1/l/I): пароль уйдёт
   в WhatsApp/Telegram, и его будут перепечатывать глазами. Источник случайности — crypto, не Math.random. */

const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const LOWER = "abcdefghijkmnopqrstuvwxyz";
const DIGITS = "23456789";
const SYMBOLS = "#@$%";

export const GENERATED_PASSWORD_LENGTH = 12;

/** Равномерное целое в [0, max): значения из «хвоста» Uint32 отбрасываются, чтобы не было смещения. */
function randomInt(max: number): number {
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buf = new Uint32Array(1);
  do {
    crypto.getRandomValues(buf);
  } while (buf[0] >= limit);
  return buf[0] % max;
}

const pick = (alphabet: string) => alphabet[randomInt(alphabet.length)];

/** 12 символов: по одной заглавной, строчной, цифре и символу из `#@$%`, остальное — буквы и цифры. */
export function generatePassword(length = GENERATED_PASSWORD_LENGTH): string {
  const rest = UPPER + LOWER + DIGITS;
  const chars = [pick(UPPER), pick(LOWER), pick(DIGITS), pick(SYMBOLS)];
  while (chars.length < length) chars.push(pick(rest));
  // Fisher–Yates: обязательные знаки не должны всегда стоять в начале
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}
