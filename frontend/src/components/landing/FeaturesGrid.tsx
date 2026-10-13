import { Clock, LayoutGrid, Smartphone } from "lucide-react";
import { Section, SectionHeading } from "./Section";
import { SECTION_IDS } from "./config";

const FEATURES = [
  { icon: Clock, title: "Запись 24/7", text: "Клиенты записываются ночью и пока мастера работают руками." },
  { icon: LayoutGrid, title: "Управление постами", text: "Распределение между подъёмниками, диагностикой и развалом." },
  { icon: Smartphone, title: "Без обучения и ПК", text: "Вся работа со смартфона прямо в браузере и Telegram." },
];

export function FeaturesGrid() {
  return (
    <Section id={SECTION_IDS.features} className="border-y border-border bg-surface/60">
      <SectionHeading title="Возможности" />
      <ul className="grid gap-4 md:grid-cols-3 md:gap-6">
        {FEATURES.map((f) => (
          <li key={f.title} className="rounded-2xl border border-border bg-surface p-5 shadow-card">
            <span className="flex size-12 items-center justify-center rounded-xl bg-brand/15 text-foreground">
              <f.icon className="size-6" aria-hidden />
            </span>
            <h3 className="mt-4 text-lg font-semibold">{f.title}</h3>
            <p className="mt-1.5 text-muted-foreground">{f.text}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}
