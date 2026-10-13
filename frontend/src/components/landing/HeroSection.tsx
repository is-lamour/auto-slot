import { ArrowUpRight, Check } from "lucide-react";
import { KzPlateStatic } from "./KzPlateStatic";
import { LinkButton } from "./LinkButton";
import { DEMO_BOOKING_PATH, SECTION_IDS } from "./config";
import { scrollToSection } from "./scroll";

const FACTS = ["14 дней бесплатно", "Без привязки карты", "Настроим услуги и посты"];

export function HeroSection() {
  return (
    <section className="py-10 md:py-20">
      <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 sm:px-6 lg:grid-cols-[1.15fr_0.85fr] lg:items-center lg:gap-12">
        <div className="animate-fade-up">
          <p className="inline-flex rounded-full border border-border bg-surface px-3 py-1 text-sm font-medium text-muted-foreground">
            Для автосервисов Казахстана
          </p>
          <h1 className="mt-4 text-[1.75rem] font-semibold leading-tight tracking-tight sm:text-4xl lg:text-5xl">
            Онлайн-запись для автосервисов. Заявки из 2ГИС и Instagram прямо в ваш Telegram
          </h1>
          <p className="mt-4 max-w-xl text-base text-muted-foreground md:text-lg">
            Клиенты записываются сами за 40 секунд. Никаких пропущенных звонков и накладок на подъёмниках
          </p>

          <div className="mt-7 flex flex-col gap-3 sm:flex-row">
            <LinkButton href={DEMO_BOOKING_PATH} target="_blank" variant="primary" size="xl" data-cta="hero-demo">
              Попробовать демо-запись
              <ArrowUpRight className="size-5" aria-hidden />
            </LinkButton>
            <button
              type="button"
              data-cta="hero-connect"
              onClick={() => scrollToSection(SECTION_IDS.contact)}
              className="inline-flex h-14 items-center justify-center rounded-lg border border-border bg-surface px-6 text-base font-medium shadow-card transition hover:bg-muted active:scale-[0.98] sm:text-lg"
            >
              Подключить автосервис
            </button>
          </div>

          <ul className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
            {FACTS.map((f) => (
              <li key={f} className="flex items-center gap-1.5">
                <Check className="size-4 text-success" aria-hidden />
                {f}
              </li>
            ))}
          </ul>
        </div>

        <div aria-hidden className="mx-auto w-full max-w-sm animate-fade-up rounded-2xl border border-border bg-surface p-5 shadow-lift">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-muted-foreground">Запись подтверждена</span>
            <span className="rounded-full bg-success/15 px-2.5 py-0.5 text-xs font-semibold text-success">Telegram</span>
          </div>
          <p className="mt-3 text-xl font-semibold">Сегодня, 14:30</p>
          <p className="text-muted-foreground">Замена масла и фильтров · 30 мин</p>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-lg bg-muted p-3">
              <dt className="text-muted-foreground">Пост</dt>
              <dd className="mt-0.5 font-medium">Подъёмник 2</dd>
            </div>
            <div className="rounded-lg bg-muted p-3">
              <dt className="text-muted-foreground">Источник</dt>
              <dd className="mt-0.5 font-medium">2ГИС</dd>
            </div>
          </dl>
          <KzPlateStatic className="mt-4" />
        </div>
      </div>
    </section>
  );
}
