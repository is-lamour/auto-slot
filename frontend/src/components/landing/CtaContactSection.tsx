import { WhatsAppIcon } from "@/components/booking/ContactIcons";
import { TelegramIcon } from "./icons";
import { LinkButton } from "./LinkButton";
import { Section } from "./Section";
import { SECTION_IDS, TELEGRAM_HANDLE, TELEGRAM_URL, WHATSAPP_CONNECT_URL, WHATSAPP_PHONE } from "./config";

export function CtaContactSection() {
  return (
    <Section id={SECTION_IDS.contact} className="bg-foreground text-background" innerClassName="max-w-3xl text-center">
      <h2 className="text-2xl font-semibold tracking-tight md:text-4xl">Подключим ваш автосервис</h2>
      <p className="mx-auto mt-3 max-w-xl text-base opacity-80 md:text-lg">
        Напишите нам: настроим услуги и посты, дадим ссылку для 2ГИС и Instagram.
      </p>
      <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:justify-center">
        <LinkButton href={WHATSAPP_CONNECT_URL} variant="whatsapp" size="xl" data-cta="contact-whatsapp">
          <WhatsAppIcon className="size-6" />
          WhatsApp {WHATSAPP_PHONE}
        </LinkButton>
        <LinkButton href={TELEGRAM_URL} variant="telegram" size="xl" data-cta="contact-telegram">
          <TelegramIcon className="size-6" />
          Telegram {TELEGRAM_HANDLE}
        </LinkButton>
      </div>
    </Section>
  );
}
