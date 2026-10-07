/* Ссылки «открыть адрес в картах». Обычные https-ссылки: на телефоне их сами перехватывают установленные
   приложения (2ГИС, Яндекс Карты, Google Maps), на компьютере открывается сайт. Поиск идёт по тексту адреса. */

export interface MapLink {
  id: "2gis" | "yandex" | "google";
  label: string;
  href: string;
}

/** «Адрес, Город»: город дописываем, только если его ещё нет в адресе (иначе «Алматы, ул. …, Алматы»). */
export function mapQuery(address: string, city?: string): string {
  const a = address.trim();
  const c = (city ?? "").trim();
  return c && !a.toLowerCase().includes(c.toLowerCase()) ? `${a}, ${c}` : a;
}

export function mapLinks(address: string, city?: string): MapLink[] {
  const q = encodeURIComponent(mapQuery(address, city));
  return [
    { id: "2gis", label: "2ГИС", href: `https://2gis.kz/search/${q}` },
    { id: "yandex", label: "Яндекс Карты", href: `https://yandex.kz/maps/?text=${q}` },
    { id: "google", label: "Google Maps", href: `https://www.google.com/maps/search/?api=1&query=${q}` },
  ];
}
