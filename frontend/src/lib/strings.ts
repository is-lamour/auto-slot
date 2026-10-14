/* Русский словарь клиентской части в виде простого объекта — только для тестов и кода вне React.
   Источник правды — locales/ru/*.json; компоненты берут тексты через useTranslation (react-i18next),
   чтобы переключаться между ru и kk. Функции-шаблоны («У вас есть запись …») здесь не нужны: см. t(…, { … }). */
import client from "@/locales/ru/client.json";
import common from "@/locales/ru/common.json";

export const t = { ...client, colorScheme: common.colorScheme, crash: common.crash } as const;
