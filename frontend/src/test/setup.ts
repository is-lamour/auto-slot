import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import i18n from "@/i18n";
import { setStoredLanguage } from "@/lib/language";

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
