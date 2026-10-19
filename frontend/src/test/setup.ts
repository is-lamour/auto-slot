import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import i18n, { loadNamespace } from "@/i18n";
import { setStoredLanguage } from "@/lib/language";

// В приложении landing и admin приходят вместе с ленивыми страницами (App.tsx); тесты рендерят страницы напрямую
await Promise.all([loadNamespace("landing"), loadNamespace("admin")]);

afterEach(async () => {
  cleanup();
  // Язык интерфейса не должен «протекать» между тестами: возвращаем русский и чистим хранилище
  setStoredLanguage("ru");
  await i18n.changeLanguage("ru");
  document.documentElement.lang = "ru";
  localStorage.clear();
  sessionStorage.clear();
});

// jsdom не реализует прокрутку
window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
