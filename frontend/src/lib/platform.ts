export type Platform = "ios" | "android" | "desktop";

/** iPadOS 13+ выдаёт себя за Mac («MacIntel»), отличаем по тачскрину. */
export function detectPlatform(nav: Pick<Navigator, "userAgent" | "platform" | "maxTouchPoints"> = navigator): Platform {
  const ua = nav.userAgent ?? "";
  if (/android/i.test(ua)) return "android";
  if (/iPhone|iPad|iPod/i.test(ua) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1)) return "ios";
  return "desktop";
}

export const isMobile = (p: Platform = detectPlatform()) => p !== "desktop";

/** Переходы браузера в одном месте: так их можно подменить в тестах (jsdom не умеет навигацию). */
export const navigation = {
  /** Перейти в этой же вкладке (схема приложения, откат на веб-версию, .ics на iOS). */
  assign: (url: string) => window.location.assign(url),
  /** Открыть в новой вкладке. */
  open: (url: string) => window.open(url, "_blank", "noopener,noreferrer"),
};
