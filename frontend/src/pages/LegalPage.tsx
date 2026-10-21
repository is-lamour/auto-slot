import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import { LandingFooter } from "@/components/landing/LandingFooter";
import { LandingHeader } from "@/components/landing/LandingHeader";
import { LEGAL_DOCS, type LegalBlock } from "@/legal/documents";
import { LEGAL_DOCS_KK } from "@/legal/documents.kk";
import { LEGAL_PATHS, type LegalDocId } from "@/legal/paths";
import { useLanguage } from "@/lib/useLanguage";
import NotFound from "./NotFound";

const DOC_IDS = Object.keys(LEGAL_PATHS) as LegalDocId[];

function Block({ block }: { block: LegalBlock }) {
  if (typeof block === "string") return <p>{block}</p>;
  if ("list" in block) {
    return (
      <ul className="list-disc space-y-1.5 pl-5">
        {block.list.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    );
  }
  return (
    <div className="space-y-1 rounded-lg border border-border bg-surface p-4">
      {block.box.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  );
}

/** Оферта, политика конфиденциальности, согласие на обработку данных (/offer, /privacy, /consent).
    Какой документ показать — по адресу, на каком языке — по языку интерфейса. Основная редакция русская:
    у казахского перевода пометка, что при расхождении действует русский текст. */
export default function LegalPage() {
  const { t } = useTranslation("landing");
  const { language } = useLanguage();
  const { pathname } = useLocation();
  const id = DOC_IDS.find((d) => LEGAL_PATHS[d] === pathname);
  const doc = id ? (language === "kk" ? LEGAL_DOCS_KK : LEGAL_DOCS)[id] : null;

  useEffect(() => {
    // Переход по ссылке из подвала лендинга не должен открывать документ с середины
    window.scrollTo(0, 0);
    if (doc) document.title = `${doc.title} — AutoSlot`;
  }, [doc]);

  if (!doc) return <NotFound />;
  const others = DOC_IDS.filter((d) => d !== doc.id);

  return (
    <div className="client-ui min-h-dvh overflow-x-clip">
      <LandingHeader showNav={false} />
      <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 md:py-12">
        <article lang={language} className="space-y-6 text-[15px] leading-relaxed break-words">
          <header className="space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{doc.title}</h1>
            <p className="text-sm text-muted-foreground">{t("legal.edition", { date: doc.edition })}</p>
            {language !== "ru" && <p className="text-sm text-muted-foreground">{t("legal.translationNote")}</p>}
          </header>
          {doc.intro.length > 0 && (
            <div className="space-y-3">
              {doc.intro.map((b, i) => (
                <Block key={i} block={b} />
              ))}
            </div>
          )}
          {doc.sections.map((s) => (
            <section key={s.heading} className="space-y-3">
              <h2 className="text-lg font-semibold tracking-tight">{s.heading}</h2>
              {s.blocks.map((b, i) => (
                <Block key={i} block={b} />
              ))}
            </section>
          ))}
        </article>

        <nav aria-label={t("legal.otherDocs")} className="mt-10 flex flex-col gap-2 border-t border-border pt-6 text-sm sm:flex-row sm:flex-wrap sm:gap-x-6">
          {others.map((d) => (
            <Link key={d} to={LEGAL_PATHS[d]} className="font-medium underline-offset-4 hover:underline">
              {t(`footer.${d}`)}
            </Link>
          ))}
          <Link to="/" className="font-medium underline-offset-4 hover:underline sm:ml-auto">
            {t("legal.back")}
          </Link>
        </nav>
      </main>
      <LandingFooter />
    </div>
  );
}
