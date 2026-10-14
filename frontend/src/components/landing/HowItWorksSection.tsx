import { CalendarCheck, Link2, Send } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Section, SectionHeading } from "./Section";
import { SECTION_IDS } from "./config";

const STEPS = [
  { id: "step1", icon: Link2 },
  { id: "step2", icon: CalendarCheck },
  { id: "step3", icon: Send },
] as const;

export function HowItWorksSection() {
  const { t } = useTranslation("landing");
  return (
    <Section id={SECTION_IDS.how}>
      <SectionHeading title={t("how.title")} lead={t("how.lead")} />
      <ol className="grid gap-4 md:grid-cols-3 md:gap-6">
        {STEPS.map((s, i) => (
          <li key={s.id} className="flex gap-4 rounded-2xl border border-border bg-surface p-5 shadow-card md:flex-col">
            <div className="flex shrink-0 items-start gap-3 md:items-center">
              <span className="flex size-11 items-center justify-center rounded-full bg-brand text-lg font-semibold text-brand-foreground">
                {i + 1}
              </span>
              <s.icon className="hidden size-6 text-muted-foreground md:block" aria-hidden />
            </div>
            <div>
              <h3 className="text-lg font-semibold leading-snug">{t(`how.${s.id}.title`)}</h3>
              <p className="mt-1.5 text-muted-foreground">{t(`how.${s.id}.text`)}</p>
            </div>
          </li>
        ))}
      </ol>
    </Section>
  );
}
