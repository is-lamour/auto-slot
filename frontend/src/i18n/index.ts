import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { DEFAULT_LANGUAGE, detectInitialLanguage, isLanguage, LANGUAGES, type Language } from "@/lib/language";
import kkAdmin from "@/locales/kk/admin.json";
import kkClient from "@/locales/kk/client.json";
import kkCommon from "@/locales/kk/common.json";
import kkLanding from "@/locales/kk/landing.json";
import ruAdmin from "@/locales/ru/admin.json";
import ruClient from "@/locales/ru/client.json";
import ruCommon from "@/locales/ru/common.json";
import ruLanding from "@/locales/ru/landing.json";

/* Словари лежат в бандле (без сетевой загрузки): язык переключается мгновенно, а инициализация синхронная,
   поэтому первый кадр уже на нужном языке. Типы ключей берутся из ru-словарей (см. i18next.d.ts). */

export const resources = {
  ru: { common: ruCommon, client: ruClient, landing: ruLanding, admin: ruAdmin },
  kk: { common: kkCommon, client: kkClient, landing: kkLanding, admin: kkAdmin },
} as const;

const initial: Language =
  typeof window === "undefined" ? DEFAULT_LANGUAGE : detectInitialLanguage(window.location.pathname, window.location.search);

void i18n.use(initReactI18next).init({
  resources,
  lng: initial,
  fallbackLng: DEFAULT_LANGUAGE,
  supportedLngs: [...LANGUAGES],
  ns: ["common", "client", "landing", "admin"],
  defaultNS: "common",
  interpolation: { escapeValue: false }, // React сам экранирует
  initAsync: false,
});

if (typeof document !== "undefined") document.documentElement.lang = initial;

/** Текущий язык интерфейса (на служебных страницах всегда ru). */
export const currentLanguage = (): Language => (isLanguage(i18n.language) ? i18n.language : DEFAULT_LANGUAGE);

/** Перевод вне React (форматтеры, ошибки): язык берётся текущий, если не передан явно. */
export const translate = (key: string, options: Record<string, unknown> = {}, lang: Language = currentLanguage()): string =>
  (i18n.t as (k: string, o: Record<string, unknown>) => string)(key, { lng: lang, ...options });

export default i18n;
