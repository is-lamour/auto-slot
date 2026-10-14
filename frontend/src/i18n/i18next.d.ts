import "i18next";
import type admin from "@/locales/ru/admin.json";
import type client from "@/locales/ru/client.json";
import type common from "@/locales/ru/common.json";
import type landing from "@/locales/ru/landing.json";

/* Ключи перевода проверяются по русским словарям: опечатка в t("…") — ошибка tsc. Паритет kk с ru следит тест. */
declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "common";
    resources: { common: typeof common; client: typeof client; landing: typeof landing; admin: typeof admin };
  }
}
