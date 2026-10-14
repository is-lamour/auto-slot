import { ArrowUpRight, Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { KzPlateStatic } from "./KzPlateStatic";
import { LinkButton } from "./LinkButton";
import { DEMO_BOOKING_PATH, SECTION_IDS } from "./config";
import { scrollToSection } from "./scroll";

const FACTS = ["hero.fact1", "hero.fact2", "hero.fact3"] as const;

export function HeroSection() {
  const { t } = useTranslation("landing");
  return (
    <section className="py-10 md:py-20">
      <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 sm:px-6 lg:grid-cols-[1.15fr_0.85fr] lg:items-center lg:gap-12">
        <div className="animate-fade-up">
          <p className="inline-flex rounded-full border border-border bg-surface px-3 py-1 text-sm font-medium text-muted-foreground">
            {t("hero.badge")}
          </p>
          <h1 className="mt-4 text-[1.75rem] font-semibold leading-tight tracking-tight sm:text-4xl lg:text-5xl">
            {t("hero.title")}
          </h1>
          <p className="mt-4 max-w-xl text-base text-muted-foreground md:text-lg">
            {t("hero.lead")}
          </p>

          <div className="mt-7 flex flex-col gap-3 sm:flex-row">
            <LinkButton href={DEMO_BOOKING_PATH} target="_blank" variant="primary" size="xl" data-cta="hero-demo">
              {t("hero.demoCta")}
              <ArrowUpRight className="size-5" aria-hidden />
            </LinkButton>
            <button
              type="button"
              data-cta="hero-connect"
              onClick={() => scrollToSection(SECTION_IDS.contact)}
              className="inline-flex h-14 items-center justify-center rounded-lg border border-border bg-surface px-6 text-base font-medium shadow-card transition hover:bg-muted active:scale-[0.98] sm:text-lg"
            >
              {t("hero.connectCta")}
            </button>
          </div>

          <ul className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
            {FACTS.map((f) => (
              <li key={f} className="flex items-center gap-1.5">
                <Check className="size-4 text-success" aria-hidden />
                {t(f)}
              </li>
            ))}
          </ul>
        </div>

        <div aria-hidden className="mx-auto w-full max-w-sm animate-fade-up rounded-2xl border border-border bg-surface p-5 shadow-lift">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-muted-foreground">{t("hero.cardStatus")}</span>
            <span className="rounded-full bg-success/15 px-2.5 py-0.5 text-xs font-semibold text-success">Telegram</span>
          </div>
          <p className="mt-3 text-xl font-semibold">{t("hero.cardWhen")}</p>
          <p className="text-muted-foreground">{t("hero.cardService")}</p>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-lg bg-muted p-3">
              <dt className="text-muted-foreground">{t("hero.cardBayLabel")}</dt>
              <dd className="mt-0.5 font-medium">{t("hero.cardBay")}</dd>
            </div>
            <div className="rounded-lg bg-muted p-3">
              <dt className="text-muted-foreground">{t("hero.cardSourceLabel")}</dt>
              <dd className="mt-0.5 font-medium">2ГИС</dd>
            </div>
          </dl>
          <KzPlateStatic className="mt-4" />
        </div>
      </div>
    </section>
  );
}
