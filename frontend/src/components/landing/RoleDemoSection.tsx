import { ArrowUpRight, Send } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { DemoRole } from "@/api/public";
import { cn } from "@/lib/cn";
import { DemoLoginButton } from "./DemoLoginButton";
import { LinkButton } from "./LinkButton";
import { Section, SectionHeading } from "./Section";
import { DEMO_BOOKING_PATH, SECTION_IDS } from "./config";

type RoleId = "client" | "master" | "owner";

interface Role {
  id: RoleId;
  /** link — обычная ссылка (демо-запись клиента); demo — вход в реальный демо-кабинет через POST /public/demo-login */
  cta: { kind: "link"; href: string } | { kind: "demo"; role: DemoRole };
}

const ROLES: readonly Role[] = [
  { id: "client", cta: { kind: "link", href: DEMO_BOOKING_PATH } },
  { id: "master", cta: { kind: "demo", role: "master" } },
  { id: "owner", cta: { kind: "demo", role: "owner" } },
];

/* ── Превью: статичные, оформлены токенами проекта ───────────────────────── */

const ClientPreview = () => {
  const { t } = useTranslation("landing");
  return (
    <div aria-hidden className="mx-auto w-full max-w-xs rounded-2xl border border-border bg-surface p-4 shadow-lift">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("preview.clientStep")}</p>
      <p className="mt-2 font-semibold">{t("preview.clientService")}</p>
      <p className="text-sm text-muted-foreground">{t("preview.clientMeta")}</p>
      <div className="mt-4 grid grid-cols-3 gap-2 text-center text-sm font-medium">
        {["10:00", "10:30", "11:00", "11:30", "12:00", "14:00"].map((time) => (
          <span
            key={time}
            className={cn("rounded-lg border border-border py-2", time === "11:00" && "border-brand bg-brand text-brand-foreground")}
          >
            {time}
          </span>
        ))}
      </div>
      <div className="mt-4 flex h-12 items-center justify-center rounded-lg bg-brand font-semibold text-brand-foreground">
        {t("preview.clientButton")}
      </div>
    </div>
  );
};

/** Повторяет формат реального сообщения бота (render_booking_message + booking_keyboard).
    Тексты бота на этапе 1 остаются русскими, поэтому и пример показываем на русском: он должен совпадать с тем, что придёт. */
const TelegramCard = () => {
  const { t } = useTranslation("landing");
  return (
    <figure aria-label={t("preview.telegramLabel")} lang="ru" className="w-full">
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
};

/** «Список записей на смену»: то, что мастер видит в телефоне. Статичное превью. */
const ShiftCard = () => {
  const { t } = useTranslation("landing");
  const shift = [
    { time: "09:00", service: t("preview.shift1Service"), bay: t("preview.bay1"), status: t("preview.shift1Status"), done: true },
    { time: "11:30", service: t("preview.shift2Service"), bay: t("preview.bay2"), status: t("preview.shift2Status"), done: false },
    { time: "14:30", service: t("preview.shift3Service"), bay: t("preview.bay2"), status: t("preview.shift3Status"), done: false },
  ];
  return (
    <section aria-label={t("preview.shiftLabel")} className="w-full rounded-2xl border border-border bg-surface p-4 shadow-card">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("preview.shiftTitle")}</p>
      <ul className="mt-3 divide-y divide-border">
        {shift.map((b) => (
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
};

const MasterPreview = () => (
  <div className="mx-auto w-full max-w-xs space-y-4">
    <TelegramCard />
    <ShiftCard />
  </div>
);

const OwnerPreview = () => {
  const { t } = useTranslation("landing");
  const bays = [
    { name: t("preview.bay1"), load: 85 },
    { name: t("preview.bay2"), load: 60 },
    { name: t("preview.bayDiag"), load: 40 },
    { name: t("preview.bayAlign"), load: 25 },
  ];
  return (
    <div aria-hidden className="mx-auto w-full max-w-sm rounded-2xl border border-border bg-surface p-4 shadow-lift">
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-lg bg-muted p-3">
          <p className="text-xs text-muted-foreground">{t("preview.ownerToday")}</p>
          <p className="text-2xl font-semibold">12</p>
        </div>
        <div className="rounded-lg bg-muted p-3">
          <p className="text-xs text-muted-foreground">{t("preview.ownerFree")}</p>
          <p className="text-2xl font-semibold">5</p>
        </div>
      </div>
      <p className="mt-4 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("preview.ownerLoad")}</p>
      <ul className="mt-2 space-y-3">
        {bays.map((b) => (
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
};

const VISUALS: Record<RoleId, () => ReactNode> = {
  client: () => <ClientPreview />,
  master: () => <MasterPreview />,
  owner: () => <OwnerPreview />,
};

export function RoleDemoSection() {
  const { t } = useTranslation("landing");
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
      <SectionHeading title={t("roles.title")} lead={t("roles.lead")} />

      <div
        role="tablist"
        aria-label={t("roles.tablistLabel")}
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
              aria-label={t(`roles.${r.id}.label`)}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActive(r.id)}
              className={cn(
                "min-h-11 rounded-lg px-2 text-sm font-medium transition sm:px-4 sm:text-[15px]",
                selected ? "bg-surface text-foreground shadow-card" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="sm:hidden">{t(`roles.${r.id}.short`)}</span>
              <span className="hidden sm:inline">{t(`roles.${r.id}.label`)}</span>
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
          <h3 className="text-xl font-semibold md:text-2xl">{t(`roles.${role.id}.label`)}</h3>
          <p className="mt-3 text-base text-muted-foreground md:text-lg">{t(`roles.${role.id}.description`)}</p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
            {role.cta.kind === "demo" ? (
              <DemoLoginButton role={role.cta.role} label={t(`roles.${role.id}.cta`)} />
            ) : (
              <LinkButton
                href={role.cta.href}
                target="_blank"
                variant="primary"
                data-cta={`demo-${role.id}`}
                className="w-full sm:w-auto"
              >
                {t(`roles.${role.id}.cta`)}
                <ArrowUpRight className="size-5" aria-hidden />
              </LinkButton>
            )}
            {role.id !== "client" && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                {role.id === "master" && <Send className="size-4 shrink-0" aria-hidden />}
                {t(`roles.${role.id}.note`)}
              </p>
            )}
          </div>
        </div>
        {VISUALS[role.id]()}
      </div>
    </Section>
  );
}
