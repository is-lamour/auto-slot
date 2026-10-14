import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import i18n from "@/i18n";
import {
  DEFAULT_LANGUAGE,
  getPreferredLanguage,
  isLocalizedPath,
  languageFromSearch,
  setStoredLanguage,
  subscribePreferredLanguage,
  watchLanguageStorage,
} from "@/lib/language";

/** Применяет язык к приложению. Стоит внутри роутера: язык зависит от адреса.
    - выбор пользователя — localStorage (ключ autoslot_language), ?lang=kk в адресе его перекрывает и запоминается;
    - кабинет, суперадминка, вход и приглашения всегда на русском, но сохранённый выбор не сбрасывается;
    - <html lang> всегда совпадает с показанным языком. */
export function LanguageProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const preferred = useSyncExternalStore(subscribePreferredLanguage, getPreferredLanguage, () => DEFAULT_LANGUAGE);
  const effective = isLocalizedPath(pathname) ? preferred : DEFAULT_LANGUAGE;
  const urlLang = languageFromSearch(params);

  useEffect(() => watchLanguageStorage(), []);

  // Появился ?lang= (в том числе при переходе по ссылке внутри приложения) — запоминаем его как выбор
  useLayoutEffect(() => {
    if (urlLang && urlLang !== getPreferredLanguage()) setStoredLanguage(urlLang);
  }, [urlLang]);

  // Выбор сменили переключателем, а в адресе остался прежний ?lang=: чиним адрес, чтобы перезагрузка не откатила язык
  const seen = useRef(preferred);
  useEffect(() => {
    if (seen.current === preferred) return;
    seen.current = preferred;
    if (urlLang && urlLang !== preferred) {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("lang", preferred);
          return next;
        },
        { replace: true },
      );
    }
  }, [preferred, urlLang, setParams]);

  useLayoutEffect(() => {
    if (i18n.language !== effective) void i18n.changeLanguage(effective);
    document.documentElement.lang = effective;
  }, [effective]);

  return <>{children}</>;
}
