import type { CSSProperties } from "react";
import type { OrgTheme } from "@/types";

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

/** Тема → CSS-переменные для корневого элемента страницы. Невалидные значения игнорируются. */
export function themeStyle(theme?: OrgTheme | null): CSSProperties {
  const style: Record<string, string> = {};
  const rgb = theme?.brand ? parseHex(theme.brand) : null;
  if (rgb) {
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
