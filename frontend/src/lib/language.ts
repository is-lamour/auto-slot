/* Язык интерфейса клиентской части, лендинга и кабинета СТО: ru (по умолчанию) и kk.
   Порядок выбора: ?lang= в адресе → localStorage → ru. Пути роутера не меняются (без префиксов /kk/…).
   Суперадминка и служебные адреса вне списка isLocalizedPath всегда на русском.

   Модуль не знает про i18next: это чистая логика и маленькое хранилище для useSyncExternalStore,
   как в colorScheme.ts. Применяет выбор компонент LanguageProvider. */

import { LEGAL_PATHS } from "@/legal/paths";

export type Language = "ru" | "kk";

export const LANGUAGE_KEY = "autoslot_language";
export const DEFAULT_LANGUAGE: Language = "ru";
export const LANGUAGES: readonly Language[] = ["ru", "kk"];

/** Подписи на самих переключателях: не переводятся, язык всегда назван на себе. */
export const LANGUAGE_CODES: Record<Language, string> = { ru: "RU", kk: "ҚАЗ" };
/** Компактная кнопка показывает код языка, НА который переключит нажатие. */
export const LANGUAGE_SWITCH_CODES: Record<Language, string> = { ru: "РУС", kk: "ҚАЗ" };

/** Локаль для Intl: даты, числа и валюта. */
export const INTL_LOCALE: Record<Language, string> = { ru: "ru-KZ", kk: "kk-KZ" };

export const isLanguage = (v: unknown): v is Language => v === "ru" || v === "kk";

const LEGAL_PAGE_PATHS = new Set(Object.values(LEGAL_PATHS));

/** Страницы с переключением языка: лендинг, запись, талон, витрина сети (этап 1), кабинет СТО с входом,
    приглашением и сбросом пароля (этап 2) и документы /offer, /privacy, /consent (есть казахский перевод).
    Суперадминка (/superadmin*) и неизвестные адреса — только русский. */
export function isLocalizedPath(pathname: string): boolean {
  const under = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);
  return (
    pathname === "/" ||
    LEGAL_PAGE_PATHS.has(pathname) ||
    under("/b") ||
    under("/c") ||
    under("/admin") ||
    under("/invite") ||
    under("/auth")
  );
}

/** Значение ?lang= из строки запроса; всё, кроме ru и kk, игнорируется. */
export function languageFromSearch(search: string | URLSearchParams): Language | null {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const v = params.get("lang");
  return isLanguage(v) ? v : null;
}

// Хранилище недоступно (приватный режим, заблокированные данные сайта): помним выбор хотя бы до перезагрузки
let memory: Language | null = null;

export function readStoredLanguage(): Language | null {
  try {
    const v = localStorage.getItem(LANGUAGE_KEY);
    if (isLanguage(v)) return v;
    return null;
  } catch {
    return memory;
  }
}

/** Выбор пользователя: сохранённый язык или русский по умолчанию. */
export const getPreferredLanguage = (): Language => readStoredLanguage() ?? memory ?? DEFAULT_LANGUAGE;

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export function subscribePreferredLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setStoredLanguage(language: Language): void {
  memory = language;
  try {
    localStorage.setItem(LANGUAGE_KEY, language);
  } catch {
    /* не критично: выбор живёт в памяти до перезагрузки */
  }
  notify();
}

/** Выбор, сделанный в другой вкладке (key === null — localStorage.clear()). */
export function watchLanguageStorage(): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === LANGUAGE_KEY) notify();
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

/** Язык, с которого стартует приложение: ?lang= (его заодно запоминаем) → localStorage → ru.
    На служебных страницах (кабинет и т. п.) всегда ru, но выбор из ?lang= всё равно сохраняется. */
export function detectInitialLanguage(pathname: string, search: string): Language {
  const fromUrl = languageFromSearch(search);
  if (fromUrl) setStoredLanguage(fromUrl);
  if (!isLocalizedPath(pathname)) return DEFAULT_LANGUAGE;
  return fromUrl ?? getPreferredLanguage();
}
