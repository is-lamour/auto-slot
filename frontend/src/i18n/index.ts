import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { DEFAULT_LANGUAGE, detectInitialLanguage, isLanguage, LANGUAGES, type Language } from "@/lib/language";
import kkClient from "@/locales/kk/client.json";
import kkCommon from "@/locales/kk/common.json";
import ruClient from "@/locales/ru/client.json";
import ruCommon from "@/locales/ru/common.json";

/* common и client лежат в основном бандле: форма записи и талон рисуют первый кадр сразу на нужном языке.
   landing и admin — отдельные чанки, их подгружает loadNamespace() вместе с кодом своих страниц (см. App.tsx).
   Типы ключей берутся из ru-словарей (см. i18next.d.ts). */

export const resources = {
  ru: { common: ruCommon, client: ruClient },
  kk: { common: kkCommon, client: kkClient },
} as const;

export type LazyNamespace = "landing" | "admin";

type Bundle = Record<string, unknown>;
const pair = (ru: Promise<{ default: Bundle }>, kk: Promise<{ default: Bundle }>) =>
  Promise.all([ru, kk]).then(([r, k]): Record<Language, Bundle> => ({ ru: r.default, kk: k.default }));

const LOADERS: Record<LazyNamespace, () => Promise<Record<Language, Bundle>>> = {
  landing: () => pair(import("@/locales/ru/landing.json"), import("@/locales/kk/landing.json")),
  admin: () => pair(import("@/locales/ru/admin.json"), import("@/locales/kk/admin.json")),
};

const loading = new Map<LazyNamespace, Promise<void>>();

/** Подгружает словарь сразу для обоих языков (переключатель языка не ждёт сети). Повторный вызов отдаёт тот же
    промис; после сетевой ошибки запись сбрасывается, и следующий вызов пробует снова. */
export function loadNamespace(ns: LazyNamespace): Promise<void> {
  let promise = loading.get(ns);
  if (!promise) {
    promise = LOADERS[ns]().then((bundles) => {
      for (const lng of LANGUAGES) i18n.addResourceBundle(lng, ns, bundles[lng], true, true);
    });
    promise.catch(() => loading.delete(ns));
    loading.set(ns, promise);
  }
  return promise;
}

const initial: Language =
  typeof window === "undefined" ? DEFAULT_LANGUAGE : detectInitialLanguage(window.location.pathname, window.location.search);

void i18n.use(initReactI18next).init({
  // Копии: i18next дописывает подгруженные словари прямо в переданный объект, а resources описывает основной бандл
  resources: { ru: { ...resources.ru }, kk: { ...resources.kk } },
  lng: initial,
  fallbackLng: DEFAULT_LANGUAGE,
  supportedLngs: [...LANGUAGES],
  ns: ["common", "client"],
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
