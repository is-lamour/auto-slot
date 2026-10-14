import { Clock, LayoutGrid, Smartphone } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Section, SectionHeading } from "./Section";
import { SECTION_IDS } from "./config";

const FEATURES = [
  { id: "round", icon: Clock },
  { id: "bays", icon: LayoutGrid },
  { id: "noPc", icon: Smartphone },
] as const;

export function FeaturesGrid() {
  const { t } = useTranslation("landing");
  return (
    <Section id={SECTION_IDS.features} className="border-y border-border bg-surface/60">
      <SectionHeading title={t("features.title")} />
      <ul className="grid gap-4 md:grid-cols-3 md:gap-6">
        {FEATURES.map((f) => (
          <li key={f.id} className="rounded-2xl border border-border bg-surface p-5 shadow-card">
            <span className="flex size-12 items-center justify-center rounded-xl bg-brand/15 text-foreground">
              <f.icon className="size-6" aria-hidden />
            </span>
            <h3 className="mt-4 text-lg font-semibold">{t(`features.${f.id}.title`)}</h3>
            <p className="mt-1.5 text-muted-foreground">{t(`features.${f.id}.text`)}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}
