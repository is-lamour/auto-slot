/** Контакты, ссылки и якоря лендинга — единственное место, где они заданы. */

/** Демо-СТО для кнопок «Попробовать демо». Локально создаётся `start-dev.cmd -Seed`. */
export const DEMO_SLUG = "test-sto";
export const DEMO_BOOKING_PATH = `/b/${DEMO_SLUG}`;
export const LOGIN_PATH = "/admin/login";

export const WHATSAPP_PHONE = "+7 707 650 1190";
export const TELEGRAM_HANDLE = "@is_bss";
export const TELEGRAM_URL = "https://t.me/is_bss";

export const whatsappUrl = (text: string) => `https://wa.me/77076501190?text=${encodeURIComponent(text)}`;

export const WHATSAPP_CONNECT_URL = whatsappUrl("Здравствуйте! Хочу подключить AutoSlot");
export const WHATSAPP_OWNER_DEMO_URL = whatsappUrl("Здравствуйте! Хочу посмотреть демо-кабинет владельца AutoSlot");
export const WHATSAPP_MASTER_DEMO_URL = whatsappUrl("Здравствуйте! Хочу посмотреть, как мастер получает записи в AutoSlot");

export const SECTION_IDS = {
  features: "features",
  demo: "demo",
  how: "how",
  pricing: "pricing",
  contact: "contact",
} as const;

export const NAV_ITEMS = [
  { id: SECTION_IDS.features, label: "Возможности" },
  { id: SECTION_IDS.demo, label: "Демо" },
  { id: SECTION_IDS.how, label: "Выгода" },
  { id: SECTION_IDS.pricing, label: "Тарифы" },
] as const;
