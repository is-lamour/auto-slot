import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { DEFAULT_LANGUAGE, isLanguage, setStoredLanguage, type Language } from "@/lib/language";

/** Текущий язык интерфейса (на служебных страницах — всегда ru) и смена выбора.
    Компонент перерисуется при смене языка, поэтому подходит и тем, кто только форматирует даты и цены. */
export function useLanguage(): { language: Language; setLanguage: (l: Language) => void } {
  const { i18n } = useTranslation();
  const language = isLanguage(i18n.language) ? i18n.language : DEFAULT_LANGUAGE;
  const setLanguage = useCallback((l: Language) => setStoredLanguage(l), []);
  return { language, setLanguage };
}
