import type { CSSProperties } from "react";
import type { OrgTheme } from "@/types";
import type { ResolvedColorScheme } from "./colorScheme";

/* Кастомизация оформления СТО. Сейчас тема приходит из org.theme (когда backend начнёт её отдавать)
   или из ?brand=RRGGBB — удобно показать владельцу, как будет выглядеть его цвет.
   Всё остальное — нейтральные токены из index.css. */

const HEX = /^#?([0-9a-f]{6})$/i;

export function parseHex(input: string): [number, number, number] | null {
  const m = HEX.exec(input.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHsl([r, g, b]: [number, number, number]): [number, number, number] {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l * 100];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h =
    max === rn ? ((gn - bn) / d) % 6 : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
  return [Math.round(((h * 60 + 360) % 360) * 10) / 10, Math.round(s * 1000) / 10, Math.round(l * 1000) / 10];
}

const luminance = ([r, g, b]: [number, number, number]) => {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** hsl(h, s%, l%) → RGB 0–255 (обратное к rgbToHsl). */
export function hslToRgb([h, s, l]: [number, number, number]): [number, number, number] {
  const sn = s / 100, ln = l / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = ln - c / 2;
  const [r, g, b] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor((((h % 360) + 360) % 360) / 60) % 6];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

const INK_HSL = "216 12% 12%";
const INK_LUM = luminance([27, 30, 34]);
const WHITE_HSL = "0 0% 100%";

/** Цвет текста на фирменной заливке: тёмный или белый — тот, у кого контраст выше. */
export function brandForeground(rgb: [number, number, number]): string {
  const l = luminance(rgb);
  return contrast(l, INK_LUM) >= contrast(l, 1) ? INK_HSL : WHITE_HSL;
}

const RADIUS: Record<NonNullable<OrgTheme["radius"]>, string> = {
  sharp: "0.25rem",
  soft: "0.75rem",
  round: "1.25rem",
};

/** Минимальный контраст заливки и рамки бренда с поверхностью (WCAG 1.4.11, нетекстовые элементы). */
export const BRAND_MIN_CONTRAST = 3;
/** Самая светлая тёмная поверхность интерфейса: --surface админки в index.css (216 12% 12%); у .client-ui она темнее. */
const DARK_SURFACE_LUM = luminance(hslToRgb([216, 12, 12]));

/** Тёмная схема: слишком тёмный бренд (тёмно-синий, чёрный) сливается с поверхностью — кнопка и рамка выбранного
    пункта пропадают. Поднимаем светлоту HSL (оттенок и насыщенность те же), пока контраст не станет ≥ 3:1.
    Достаточно светлый бренд возвращается как есть.

    Для светлой схемы подстройки нет сознательно: стандартный жёлтый #ffc400 на светлом фоне даёт ~1,4:1, и правило
    3:1 перекрасило бы в охру бренд большинства СТО. Читаемость текста на заливке от схемы не зависит —
    brandForeground() выбирает тёмный или белый по контрасту с самой заливкой. */
export function brandForScheme(rgb: [number, number, number], scheme: ResolvedColorScheme): [number, number, number] {
  if (scheme !== "dark" || contrast(luminance(rgb), DARK_SURFACE_LUM) >= BRAND_MIN_CONTRAST) return rgb;
  const [h, s, l] = rgbToHsl(rgb);
  for (let next = l + 0.5; next <= 100; next += 0.5) {
    const candidate = hslToRgb([h, s, next]);
    if (contrast(luminance(candidate), DARK_SURFACE_LUM) >= BRAND_MIN_CONTRAST) return candidate;
  }
  return [255, 255, 255];
}

/** Тема → CSS-переменные для корневого элемента страницы. Невалидные значения игнорируются.
    scheme — реально показанная схема (useColorScheme().resolved): от неё зависит подстройка бренда. */
export function themeStyle(theme?: OrgTheme | null, scheme: ResolvedColorScheme = "light"): CSSProperties {
  const style: Record<string, string> = {};
  const parsed = theme?.brand ? parseHex(theme.brand) : null;
  if (parsed) {
    const rgb = brandForScheme(parsed, scheme);
    const [h, s, l] = rgbToHsl(rgb);
    style["--brand"] = `${h} ${s}% ${l}%`;
    style["--brand-foreground"] = brandForeground(rgb);
  }
  if (theme?.radius && RADIUS[theme.radius]) style["--radius"] = RADIUS[theme.radius];
  return style as CSSProperties;
}

/** Тема организации + превью-переопределение из адресной строки (?brand=2563eb&radius=round). */
export function resolveTheme(orgTheme: OrgTheme | null | undefined, search: URLSearchParams): OrgTheme {
  const brand = search.get("brand");
  const radius = search.get("radius") as OrgTheme["radius"] | null;
  return {
    ...orgTheme,
    ...(brand && parseHex(brand) ? { brand: brand.startsWith("#") ? brand : `#${brand}` } : {}),
    ...(radius && radius in RADIUS ? { radius } : {}),
  };
}
