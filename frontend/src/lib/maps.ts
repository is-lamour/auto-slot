/* Ссылки «открыть адрес в картах».
   Компьютер: обычные https-ссылки, открывается сайт карт.
   Телефон: нативные схемы приложений (dgis://, yandexmaps://, maps://) с откатом на веб-версию, если приложения нет;
   Google Maps — https-ссылка, её сама перехватывает установленное приложение. Поиск везде по тексту адреса. */

import { navigation, type Platform } from "./platform";

export type MapId = "2gis" | "yandex" | "google" | "apple";

export interface MapLink {
  id: MapId;
  label: string;
  /** Веб-ссылка: на компьютере открывается как есть, на телефоне — откат, если приложения нет. */
  href: string;
  /** Схема приложения (только телефон). Нет — открывается href. */
  appHref?: string;
}

/** «Адрес, Город»: город дописываем, только если его ещё нет в адресе (иначе «Алматы, ул. …, Алматы»). */
export function mapQuery(address: string, city?: string): string {
  const a = address.trim();
  const c = (city ?? "").trim();
  return c && !a.toLowerCase().includes(c.toLowerCase()) ? `${a}, ${c}` : a;
}

function allLinks(address: string, city?: string): Record<MapId, MapLink> {
  const q = encodeURIComponent(mapQuery(address, city));
  return {
    "2gis": { id: "2gis", label: "2ГИС", href: `https://2gis.kz/search/${q}`, appHref: `dgis://2gis.ru/search/${q}` },
    yandex: {
      id: "yandex",
      label: "Яндекс Карты",
      href: `https://yandex.kz/maps/?text=${q}`,
      appHref: `yandexmaps://maps.yandex.ru/?text=${q}`,
    },
    google: { id: "google", label: "Google Maps", href: `https://www.google.com/maps/search/?api=1&query=${q}` },
    apple: { id: "apple", label: "Apple Maps", href: `https://maps.apple.com/?daddr=${q}`, appHref: `maps://?daddr=${q}` },
  };
}

/** Меню для компьютера: 2ГИС, Яндекс, Google. */
export function mapLinks(address: string, city?: string): MapLink[] {
  const l = allLinks(address, city);
  return [l["2gis"], l.yandex, l.google];
}

/** Приложения для телефона: iOS — 2ГИС, Яндекс, Apple Maps; Android — 2ГИС, Яндекс, Google Maps. */
export function mobileMapLinks(platform: Exclude<Platform, "desktop">, address: string, city?: string): MapLink[] {
  const l = allLinks(address, city);
  if (platform === "ios") return [l["2gis"], l.yandex, l.apple];
  const q = encodeURIComponent(mapQuery(address, city));
  return [l["2gis"], l.yandex, { ...l.google, href: `https://www.google.com/maps/dir/?api=1&destination=${q}` }];
}

const PREF_KEY = "autoslot:map-app";
const FALLBACK_MS = 1500;

/** Любимое приложение карт водителя (в localStorage; если хранилище недоступно — просто не помним). */
export function getPreferredMap(): MapId | null {
  try {
    const v = localStorage.getItem(PREF_KEY);
    return v === "2gis" || v === "yandex" || v === "google" || v === "apple" ? v : null;
  } catch {
    return null;
  }
}

export function setPreferredMap(id: MapId | null): void {
  try {
    if (id) localStorage.setItem(PREF_KEY, id);
    else localStorage.removeItem(PREF_KEY);
  } catch {
    /* приватный режим — не критично */
  }
}

/**
 * Открывает ссылку на телефоне. Со схемой: переходим в приложение, а если за 1,5 с страница не ушла в фон
 * (blur / pagehide / visibilitychange) — приложения нет, открываем веб-версию.
 */
export function openMap(link: MapLink): void {
  if (!link.appHref) {
    navigation.open(link.href);
    return;
  }
  let left = false;
  const onLeave = () => {
    left = true;
  };
  const onVisibility = () => {
    if (document.hidden) left = true;
  };
  window.addEventListener("blur", onLeave);
  window.addEventListener("pagehide", onLeave);
  document.addEventListener("visibilitychange", onVisibility);
  window.setTimeout(() => {
    window.removeEventListener("blur", onLeave);
    window.removeEventListener("pagehide", onLeave);
    document.removeEventListener("visibilitychange", onVisibility);
    if (!left && !document.hidden) navigation.assign(link.href);
  }, FALLBACK_MS);
  navigation.assign(link.appHref);
}
