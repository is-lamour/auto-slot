/* Цветовая схема интерфейса: light / dark / system. Намеренно НЕ «theme»: тема — это брендинг СТО (lib/theme.ts).
   Выбор хранится только в localStorage этого браузера; на сервер не уходит и политикой demo_forbidden не блокируется.

   Источник правды — localStorage + matchMedia, а не переменная модуля: снимок каждый раз читается заново и кэшируется
   только ради стабильной ссылки для useSyncExternalStore. Блокирующий public/color-scheme-init.js делает то же самое до
   отрисовки (без инлайна: CSP script-src 'self'); тест следит, чтобы две реализации не разошлись. */

export type ColorScheme = "light" | "dark" | "system";
/** Что реально показано: `system` разрешается в одно из двух по настройке ОС. */
export type ResolvedColorScheme = "light" | "dark";

export const COLOR_SCHEME_KEY = "autoslot_color_scheme";
export const DEFAULT_COLOR_SCHEME: ColorScheme = "system";
export const COLOR_SCHEMES: readonly ColorScheme[] = ["light", "dark", "system"];

/** Цвет адресной строки браузера (meta theme-color). Те же значения, что в public/color-scheme-init.js. */
export const THEME_COLORS: Record<ResolvedColorScheme, string> = { light: "#eeeff0", dark: "#121416" };

const DARK_QUERY = "(prefers-color-scheme: dark)";

export const isColorScheme = (v: unknown): v is ColorScheme => v === "light" || v === "dark" || v === "system";

// Хранилище недоступно (приватный режим, заблокированные данные сайта): помним выбор хотя бы до перезагрузки
let memory: ColorScheme | null = null;

export function readStoredColorScheme(): ColorScheme {
  try {
    const v = localStorage.getItem(COLOR_SCHEME_KEY);
    return isColorScheme(v) ? v : DEFAULT_COLOR_SCHEME;
  } catch {
    return memory ?? DEFAULT_COLOR_SCHEME;
  }
}

export function systemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try {
    return window.matchMedia(DARK_QUERY).matches;
  } catch {
    return false;
  }
}

export function resolveColorScheme(scheme: ColorScheme, prefersDark: boolean = systemPrefersDark()): ResolvedColorScheme {
  if (scheme === "system") return prefersDark ? "dark" : "light";
  return scheme;
}

/** Атрибут на <html> (по нему переключаются токены в index.css) и цвет адресной строки. */
export function applyColorScheme(resolved: ResolvedColorScheme): void {
  const root = document.documentElement;
  root.setAttribute("data-color-scheme", resolved);
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.appendChild(meta);
  }
  meta.removeAttribute("media"); // иначе браузер выбрал бы метатег по теме ОС, а не по выбору пользователя
  meta.setAttribute("content", THEME_COLORS[resolved]);
}

// ── маленькое хранилище для useSyncExternalStore ─────────────────────────────

export interface ColorSchemeSnapshot {
  colorScheme: ColorScheme;
  resolved: ResolvedColorScheme;
}

const listeners = new Set<() => void>();
let cache: ColorSchemeSnapshot = { colorScheme: DEFAULT_COLOR_SCHEME, resolved: "light" };

export const SERVER_SNAPSHOT: ColorSchemeSnapshot = cache;

export function getColorSchemeSnapshot(): ColorSchemeSnapshot {
  const colorScheme = readStoredColorScheme();
  const resolved = resolveColorScheme(colorScheme);
  if (cache.colorScheme !== colorScheme || cache.resolved !== resolved) cache = { colorScheme, resolved };
  return cache;
}

export function subscribeColorScheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const notify = () => listeners.forEach((l) => l());

export function setStoredColorScheme(scheme: ColorScheme): void {
  memory = scheme;
  try {
    localStorage.setItem(COLOR_SCHEME_KEY, scheme);
  } catch {
    /* не критично: выбор живёт в памяти до перезагрузки */
  }
  notify();
}

/** Реакция на внешние изменения: смена темы ОС (важна при `system`) и выбор, сделанный в другой вкладке. */
export function watchColorSchemeEnvironment(): () => void {
  const mq = typeof window.matchMedia === "function" ? window.matchMedia(DARK_QUERY) : null;
  const onSystem = () => notify();
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === COLOR_SCHEME_KEY) notify(); // key === null — localStorage.clear()
  };
  if (mq?.addEventListener) mq.addEventListener("change", onSystem);
  else mq?.addListener?.(onSystem); // Safari < 14
  window.addEventListener("storage", onStorage);
  return () => {
    if (mq?.removeEventListener) mq.removeEventListener("change", onSystem);
    else mq?.removeListener?.(onSystem);
    window.removeEventListener("storage", onStorage);
  };
}
