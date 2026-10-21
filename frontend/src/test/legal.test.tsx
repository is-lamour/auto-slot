import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import App from "@/App";
import i18n from "@/i18n";
import { CONSENT_VERSION, LEGAL_DOCS } from "@/legal/documents";
import { LEGAL_PATHS } from "@/legal/paths";
import Landing from "@/pages/Landing";
import LegalPage from "@/pages/LegalPage";

/* Юридические страницы (/offer, /privacy, /consent): ссылки в подвале лендинга, содержимое, язык. */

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
    expect(screen.queryByText("Документ опубликован на русском языке.")).not.toBeInTheDocument();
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

  it("при казахском интерфейсе — пометка, что документ на русском; текст документа не переводится", async () => {
    await i18n.changeLanguage("kk");
    renderAt("/privacy");
    expect(screen.getByText("Құжат орыс тілінде жарияланған.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(LEGAL_DOCS.privacy.title);
    expect(screen.getByRole("article")).toHaveAttribute("lang", "ru");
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
