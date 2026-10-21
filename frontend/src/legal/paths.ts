/* Адреса юридических страниц. Отдельно от текстов (documents.ts): форме записи нужны только ссылки,
   а тексты документов грузятся вместе со страницей документа. */
export type LegalDocId = "offer" | "privacy" | "consent";

export const LEGAL_PATHS: Record<LegalDocId, string> = {
  offer: "/offer",
  privacy: "/privacy",
  consent: "/consent",
};
