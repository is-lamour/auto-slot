import { ArrowUpRight, Send } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { DemoRole } from "@/api/public";
import { cn } from "@/lib/cn";
import { DemoLoginButton } from "./DemoLoginButton";
import { LinkButton } from "./LinkButton";
import { Section, SectionHeading } from "./Section";
import { DEMO_BOOKING_PATH, SECTION_IDS } from "./config";

type RoleId = "client" | "master" | "owner";

interface Role {
  id: RoleId;
  /** Полное название: подпись вкладки на ≥ sm и accessible name */
  label: string;
  /** Короткая подпись, чтобы три вкладки помещались в 360 px */
  short: string;
  description: string;
  /** link — обычная ссылка (демо-запись клиента); demo — вход в реальный демо-кабинет через POST /public/demo-login */
  cta: { kind: "link"; label: string; href: string } | { kind: "demo"; label: string; role: DemoRole };
  /** Короткая пометка рядом с кнопкой */
  note?: string;
  visual: ReactNode;
}

/* ── Превью: статичные, оформлены токенами проекта ───────────────────────── */

const ClientPreview = () => (
  <div aria-hidden className="mx-auto w-full max-w-xs rounded-2xl border border-border bg-surface p-4 shadow-lift">
    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Запись · шаг 2 из 3</p>
    <p className="mt-2 font-semibold">Замена масла и фильтров</p>
    <p className="text-sm text-muted-foreground">30 мин · Подъёмник 2</p>
    <div className="mt-4 grid grid-cols-3 gap-2 text-center text-sm font-medium">
      {["10:00", "10:30", "11:00", "11:30", "12:00", "14:00"].map((t) => (
        <span
          key={t}
          className={cn("rounded-lg border border-border py-2", t === "11:00" && "border-brand bg-brand text-brand-foreground")}
        >
          {t}
        </span>
      ))}
    </div>
    <div className="mt-4 flex h-12 items-center justify-center rounded-lg bg-brand font-semibold text-brand-foreground">
      Записаться
    </div>
  </div>
);

/** Повторяет формат реального сообщения бота (render_booking_message + booking_keyboard). */
const TelegramCard = () => (
  <figure aria-label="Пример уведомления Telegram-бота" className="w-full">
    <div className="rounded-2xl rounded-bl-md border border-border bg-surface p-4 shadow-lift">
      <p className="text-xs font-semibold text-[#1a86bb]">AutoSlot · бот</p>
      <div className="mt-2 space-y-1 text-sm leading-snug">
        <p className="font-semibold">🔔 Новая запись на СТО: Nomad Auto!</p>
        <p>Услуга: Замена масла и фильтров (30 мин)</p>
        <p>Время: Сегодня, 14:30 - 15:00</p>
        <p>Авто: Toyota Camry, 123 ABC 02</p>
        <p>Клиент: Асхат (+7 701 000 00 00)</p>
        <p>Пост: Подъёмник 2</p>
      </div>
    </div>
    <div className="mt-1.5 grid grid-cols-2 gap-1.5 text-center text-sm font-medium">
      <span className="rounded-lg border border-border bg-surface py-2">✅ Подтвердить</span>
      <span className="rounded-lg border border-border bg-surface py-2">❌ Отклонить</span>
      <span className="col-span-2 rounded-lg border border-border bg-surface py-2">💬 Написать в WhatsApp</span>
    </div>
  </figure>
);

const SHIFT = [
  { time: "09:00", service: "Диагностика ходовой части", bay: "Подъёмник 1", status: "Выполнено", done: true },
  { time: "11:30", service: "Замена тормозных колодок", bay: "Подъёмник 2", status: "Подтверждена", done: false },
  { time: "14:30", service: "Замена масла и фильтров", bay: "Подъёмник 2", status: "Новая", done: false },
];

/** «Список записей на смену»: то, что мастер видит в телефоне. Статичное превью. */
const ShiftCard = () => (
  <section aria-label="Пример списка записей на смену" className="w-full rounded-2xl border border-border bg-surface p-4 shadow-card">
    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Моя смена · сегодня</p>
    <ul className="mt-3 divide-y divide-border">
      {SHIFT.map((b) => (
        <li key={b.time} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
          <span className="w-12 shrink-0 text-base font-semibold">{b.time}</span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium leading-snug">{b.service}</span>
            <span className="block text-xs text-muted-foreground">{b.bay}</span>
          </span>
          <span
            className={cn(
              "shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold",
              b.done ? "bg-success/15 text-success" : "bg-muted text-muted-foreground",
            )}
          >
            {b.status}
          </span>
        </li>
      ))}
    </ul>
  </section>
);

const MasterPreview = () => (
  <div className="mx-auto w-full max-w-xs space-y-4">
    <TelegramCard />
    <ShiftCard />
  </div>
);

const BAYS = [
  { name: "Подъёмник 1", load: 85 },
  { name: "Подъёмник 2", load: 60 },
  { name: "Диагностика", load: 40 },
  { name: "Развал-схождение", load: 25 },
];

const OwnerPreview = () => (
  <div aria-hidden className="mx-auto w-full max-w-sm rounded-2xl border border-border bg-surface p-4 shadow-lift">
    <div className="grid grid-cols-2 gap-3">
      <div className="rounded-lg bg-muted p-3">
        <p className="text-xs text-muted-foreground">Записей сегодня</p>
        <p className="text-2xl font-semibold">12</p>
      </div>
      <div className="rounded-lg bg-muted p-3">
        <p className="text-xs text-muted-foreground">Свободных окон</p>
        <p className="text-2xl font-semibold">5</p>
      </div>
    </div>
    <p className="mt-4 text-xs font-medium uppercase tracking-wide text-muted-foreground">Загрузка постов</p>
    <ul className="mt-2 space-y-3">
      {BAYS.map((b) => (
        <li key={b.name}>
          <div className="flex justify-between text-sm">
            <span>{b.name}</span>
            <span className="font-medium">{b.load}%</span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-brand" style={{ width: `${b.load}%` }} />
          </div>
        </li>
      ))}
    </ul>
  </div>
);

const ROLES: Role[] = [
  {
    id: "client",
    label: "Для клиента",
    short: "Клиент",
    description:
      "Выбор услуги, поста и времени за 40 секунд со смартфона без установки приложений. Ссылка открывается прямо из 2ГИС, Instagram или WhatsApp.",
    cta: { kind: "link", label: "Открыть демо-запись клиента", href: DEMO_BOOKING_PATH },
    visual: <ClientPreview />,
  },
  {
    id: "master",
    label: "Для мастера",
    short: "Мастер",
    description:
      "Чистый список записей на смену в телефоне и мгновенные уведомления в Telegram о новом клиенте: без звонков и бумажных журналов.",
    cta: { kind: "demo", label: "Войти в демо-кабинет мастера", role: "master" },
    note: "Уведомления также приходят в Telegram",
    visual: <MasterPreview />,
  },
  {
    id: "owner",
    label: "Для владельца / управляющего",
    short: "Владелец",
    description:
      "Общая загрузка всех постов, контроль записей, управление расписанием и командой: с телефона, в любой момент.",
    cta: { kind: "demo", label: "Войти в демо-кабинет владельца", role: "owner" },
    note: "Посты, журнал записей и услуги. Без пароля и регистрации",
    visual: <OwnerPreview />,
  },
];

export function RoleDemoSection() {
  const [active, setActive] = useState<RoleId>("client");
  const uid = useId();
  const tabRefs = useRef<Partial<Record<RoleId, HTMLButtonElement | null>>>({});
  const role = ROLES.find((r) => r.id === active)!;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = ROLES.findIndex((r) => r.id === active);
    let next = i;
    if (e.key === "ArrowRight") next = (i + 1) % ROLES.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + ROLES.length) % ROLES.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = ROLES.length - 1;
    else return;
    e.preventDefault();
    setActive(ROLES[next].id);
    tabRefs.current[ROLES[next].id]?.focus();
  };

  return (
    <Section id={SECTION_IDS.demo} className="border-y border-border bg-surface/60">
      <SectionHeading
        title="Система глазами каждого участника"
        lead="Посмотрите, как AutoSlot выглядит для клиента, мастера и владельца: выберите роль."
      />

      <div
        role="tablist"
        aria-label="Роль"
        onKeyDown={onKeyDown}
        className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1 md:inline-grid"
      >
        {ROLES.map((r) => {
          const selected = r.id === active;
          return (
            <button
              key={r.id}
              ref={(el) => {
                tabRefs.current[r.id] = el;
              }}
              type="button"
              role="tab"
              id={`${uid}-tab-${r.id}`}
              aria-selected={selected}
              aria-controls={`${uid}-panel-${r.id}`}
              aria-label={r.label}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActive(r.id)}
              className={cn(
                "min-h-11 rounded-lg px-2 text-sm font-medium transition sm:px-4 sm:text-[15px]",
                selected ? "bg-surface text-foreground shadow-card" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="sm:hidden">{r.short}</span>
              <span className="hidden sm:inline">{r.label}</span>
            </button>
          );
        })}
      </div>

      <div
        key={role.id}
        role="tabpanel"
        id={`${uid}-panel-${role.id}`}
        aria-labelledby={`${uid}-tab-${role.id}`}
        tabIndex={0}
        className="mt-6 grid animate-fade-up gap-8 rounded-2xl md:mt-8 lg:grid-cols-2 lg:items-center lg:gap-12"
      >
        <div>
          <h3 className="text-xl font-semibold md:text-2xl">{role.label}</h3>
          <p className="mt-3 text-base text-muted-foreground md:text-lg">{role.description}</p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
            {role.cta.kind === "demo" ? (
              <DemoLoginButton role={role.cta.role} label={role.cta.label} />
            ) : (
              <LinkButton
                href={role.cta.href}
                target="_blank"
                variant="primary"
                data-cta={`demo-${role.id}`}
                className="w-full sm:w-auto"
              >
                {role.cta.label}
                <ArrowUpRight className="size-5" aria-hidden />
              </LinkButton>
            )}
            {role.note && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                {role.id === "master" && <Send className="size-4 shrink-0" aria-hidden />}
                {role.note}
              </p>
            )}
          </div>
        </div>
        {role.visual}
      </div>
    </Section>
  );
}
