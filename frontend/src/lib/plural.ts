/** Форма числительного для склонения: 1 → One, 2–4 → Few, остальное (и 11–14) → Many.
    Правило русского языка, считается вручную: Intl.PluralRules зависит от данных локали браузера.
    В казахском формы не различаются: во всех трёх ключах словаря одинаковый текст. */
export type PluralForm = "One" | "Few" | "Many";

export function pluralForm(n: number): PluralForm {
  const n10 = Math.abs(n) % 10;
  const n100 = Math.abs(n) % 100;
  if (n10 === 1 && n100 !== 11) return "One";
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return "Few";
  return "Many";
}
