/* Название СТО → slug для адреса /b/<slug>: «Нур Авто» → «nur-avto».
   Правила совпадают с backend (app/core/slug.py): a-z, 0-9 и одиночные дефисы между ними, 3–40 символов. */

const RU: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l",
  м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh",
  щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  // казахские буквы
  ә: "a", ғ: "g", қ: "k", ң: "n", ө: "o", ұ: "u", ү: "u", һ: "h", і: "i",
};

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SLUG_MIN = 3;
export const SLUG_MAX = 40;

/** Служебные пути сайта и API: slug с таким именем backend отклоняет (code=reserved_slug). */
export const RESERVED_SLUGS: readonly string[] = [
  "admin", "superadmin", "api", "auth", "public", "health", "static", "b", "t", "login", "assets",
];
export const isReservedSlug = (slug: string) => RESERVED_SLUGS.includes(slug);

export function slugify(name: string): string {
  const latin = [...name.toLowerCase()].map((ch) => RU[ch] ?? ch).join("");
  return latin
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, "");
}

export const isValidSlug = (slug: string) => slug.length >= SLUG_MIN && slug.length <= SLUG_MAX && SLUG_RE.test(slug);
