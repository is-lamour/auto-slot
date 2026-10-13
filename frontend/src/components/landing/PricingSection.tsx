import { Check } from "lucide-react";
import { WhatsAppIcon } from "@/components/booking/ContactIcons";
import { LinkButton } from "./LinkButton";
import { Section } from "./Section";
import { SECTION_IDS, WHATSAPP_CONNECT_URL } from "./config";

const POINTS = [
  "Поможем настроить услуги и посты: специалист сделает это вместе с вами",
  "Без привязки банковской карты",
  "Условия после пилота обсуждаются индивидуально, под количество постов",
];

export function PricingSection() {
  return (
    <Section id={SECTION_IDS.pricing} innerClassName="max-w-3xl">
      <div className="rounded-3xl border border-border bg-surface p-6 shadow-lift sm:p-10">
        <p className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Пилотный запуск</p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight md:text-5xl">14 дней бесплатного тестового периода</h2>
        <ul className="mt-6 space-y-3">
          {POINTS.map((p) => (
            <li key={p} className="flex gap-3 text-base md:text-lg">
              <Check className="mt-1 size-5 shrink-0 text-success" aria-hidden />
              {p}
            </li>
          ))}
        </ul>
        <LinkButton
          href={WHATSAPP_CONNECT_URL}
          variant="whatsapp"
          size="xl"
          data-cta="pricing-whatsapp"
          className="mt-8 w-full sm:w-auto"
        >
          <WhatsAppIcon className="size-5" />
          Обсудить условия в WhatsApp
        </LinkButton>
      </div>
    </Section>
  );
}
