import { CalendarCheck, Link2, Send } from "lucide-react";
import { Section, SectionHeading } from "./Section";
import { SECTION_IDS } from "./config";

const STEPS = [
  {
    icon: Link2,
    title: "Ссылка в 2ГИС, Instagram или WhatsApp",
    text: "Одна ссылка на запись вашего автосервиса: в профиле, шапке или ответе в мессенджере.",
  },
  {
    icon: CalendarCheck,
    title: "Клиент записывается сам",
    text: "Выбирает услугу и свободное время: занятые посты и накладки исключены.",
  },
  {
    icon: Send,
    title: "Подтверждение в Telegram",
    text: "Мастер и СТО мгновенно получают заявку в Telegram и подтверждают её одной кнопкой.",
  },
];

export function HowItWorksSection() {
  return (
    <Section id={SECTION_IDS.how}>
      <SectionHeading title="Как это работает" lead="Меньше звонков и пропущенных заявок, больше заполненных постов." />
      <ol className="grid gap-4 md:grid-cols-3 md:gap-6">
        {STEPS.map((s, i) => (
          <li key={s.title} className="flex gap-4 rounded-2xl border border-border bg-surface p-5 shadow-card md:flex-col">
            <div className="flex shrink-0 items-start gap-3 md:items-center">
              <span className="flex size-11 items-center justify-center rounded-full bg-brand text-lg font-semibold text-brand-foreground">
                {i + 1}
              </span>
              <s.icon className="hidden size-6 text-muted-foreground md:block" aria-hidden />
            </div>
            <div>
              <h3 className="text-lg font-semibold leading-snug">{s.title}</h3>
              <p className="mt-1.5 text-muted-foreground">{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </Section>
  );
}
