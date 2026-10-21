import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import App from "@/App";
import i18n from "@/i18n";
import { CONSENT_VERSION, LEGAL_DOCS, type LegalBlock } from "@/legal/documents";
import { LEGAL_DOCS_KK } from "@/legal/documents.kk";
import { LEGAL_PATHS } from "@/legal/paths";
import { setStoredLanguage } from "@/lib/language";
import Landing from "@/pages/Landing";
import LegalPage from "@/pages/LegalPage";

/* Юридические страницы (/offer, /privacy, /consent): ссылки в подвале лендинга, содержимое, русская редакция
   и казахский перевод. */

/** «Скелет» блока: тип и число пунктов — у перевода должен совпадать с русским текстом */
const shape = (b: LegalBlock) => (typeof b === "string" ? "p" : "list" in b ? `list:${b.list.length}` : `box:${b.box.length}`);

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <LegalPage />
    </MemoryRouter>,
  );

describe("документы на сайте", () => {
  it("подвал лендинга ведёт на оферту, политику и согласие", () => {
    render(
      <MemoryRouter>
        <Landing />
      </MemoryRouter>,
    );
    const docs = screen.getByRole("navigation", { name: "Документы" });
    expect(within(docs).getByRole("link", { name: "Публичная оферта" })).toHaveAttribute("href", "/offer");
    expect(within(docs).getByRole("link", { name: "Политика конфиденциальности" })).toHaveAttribute("href", "/privacy");
    expect(within(docs).getByRole("link", { name: "Согласие на обработку данных" })).toHaveAttribute("href", "/consent");
  });

  it.each(Object.entries(LEGAL_PATHS))("%s: заголовок, редакция, разделы и ссылки на другие документы", (id, path) => {
    const doc = LEGAL_DOCS[id as keyof typeof LEGAL_DOCS];
    renderAt(path);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(doc.title);
    expect(screen.getByText(`Редакция от ${doc.edition}`)).toBeInTheDocument();
    for (const s of doc.sections) expect(screen.getByRole("heading", { level: 2, name: s.heading })).toBeInTheDocument();
    const others = screen.getByRole("navigation", { name: "Другие документы" });
    expect(within(others).getAllByRole("link")).toHaveLength(3); // два других документа + «На главную»
    expect(within(others).queryByRole("link", { name: new RegExp(`^${doc.title}`) })).not.toBeInTheDocument();
    expect(document.title).toBe(`${doc.title} — AutoSlot`);
    expect(screen.queryByText(/При расхождении текстов/)).not.toBeInTheDocument(); // пометка только у перевода
  });

  it("оферта: реквизиты ИП и правила возврата; тарифы на сайте не публикуются", () => {
    renderAt("/offer");
    expect(screen.getByText(/ИИН: 050214551377/)).toBeInTheDocument();
    expect(screen.getByText(/ИИК KZ71722S000057280459/)).toBeInTheDocument();
    expect(screen.getByText(/пропорционально фактически уплаченной сумме/)).toBeInTheDocument();
    expect(screen.getByText(/Тарифы не публикуются на сайте/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/9\s?900|17\s?900|24\s?900/); // цены — только в PDF для СТО
  });

  it("согласие: трансграничная передача через Telegram и способ отзыва", () => {
    renderAt("/consent");
    expect(screen.getByText(/трансграничную передачу/)).toBeInTheDocument();
    expect(screen.getByText(/islambaltabaev12@gmail\.com/)).toBeInTheDocument();
    expect(CONSENT_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const [d, m, y] = LEGAL_DOCS.consent.edition.split(".");
    expect(CONSENT_VERSION).toBe(`${y}-${m}-${d}`); // редакция в записи = дата в шапке документа
  });

  it("при казахском интерфейсе — казахский перевод с пометкой, что основная редакция русская", async () => {
    await i18n.changeLanguage("kk");
    renderAt("/privacy");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(LEGAL_DOCS_KK.privacy.title);
    expect(screen.getByText(/орыс тіліндегі нұсқа басым болады/)).toBeInTheDocument();
    expect(screen.getByText("21.10.2026 редакциясы")).toBeInTheDocument();
    expect(screen.getByRole("article")).toHaveAttribute("lang", "kk");
    expect(document.title).toBe(`${LEGAL_DOCS_KK.privacy.title} — AutoSlot`);
    const others = screen.getByRole("navigation", { name: "Басқа құжаттар" });
    expect(within(others).getByRole("link", { name: "Жария оферта" })).toHaveAttribute("href", "/offer");
  });

  it.each(Object.keys(LEGAL_PATHS))("%s: казахский перевод повторяет структуру русского текста и реквизиты", (id) => {
    const ru = LEGAL_DOCS[id as keyof typeof LEGAL_DOCS];
    const kk = LEGAL_DOCS_KK[id as keyof typeof LEGAL_DOCS_KK];
    expect(kk.id).toBe(ru.id);
    expect(kk.edition).toBe(ru.edition);
    expect(kk.title).not.toBe(ru.title);
    expect(kk.intro.map(shape)).toEqual(ru.intro.map(shape));
    expect(kk.sections.map((s) => s.heading.split(".")[0])).toEqual(ru.sections.map((s) => s.heading.split(".")[0])); // номера разделов
    expect(kk.sections.map((s) => s.blocks.map(shape))).toEqual(ru.sections.map((s) => s.blocks.map(shape)));
    // Цифры (ИИН, счёт, телефон, сроки, проценты) в переводе те же, что в оригинале
    const digits = (d: typeof ru) => JSON.stringify(d).match(/\d+/g)!.sort();
    expect(digits(kk)).toEqual(digits(ru));
  });

  it("как у посетителя: выбранный на сайте казахский действует на страницах документов (через LanguageProvider)", async () => {
    // Регрессия: адреса документов не были в isLocalizedPath — LanguageProvider принудительно включал русский
    setStoredLanguage("kk");
    for (const [id, path] of Object.entries(LEGAL_PATHS)) {
      window.history.pushState({}, "", path);
      const { unmount } = render(<App />);
      expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(LEGAL_DOCS_KK[id as keyof typeof LEGAL_DOCS_KK].title);
      expect(screen.getByRole("navigation", { name: "Құжаттар" })).toBeInTheDocument(); // подвал тоже на казахском
      expect(document.documentElement.lang).toBe("kk");
      unmount();
    }
    window.history.pushState({}, "", "/");
  });

  it("маршруты /offer, /privacy, /consent открываются в приложении", async () => {
    for (const [id, path] of Object.entries(LEGAL_PATHS)) {
      window.history.pushState({}, "", path);
      const { unmount } = render(<App />);
      expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(LEGAL_DOCS[id as keyof typeof LEGAL_DOCS].title);
      unmount();
    }
    window.history.pushState({}, "", "/");
  });
});
