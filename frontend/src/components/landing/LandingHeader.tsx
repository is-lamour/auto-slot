import { CalendarClock } from "lucide-react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { WhatsAppIcon } from "@/components/booking/ContactIcons";
import { ColorSchemeSwitcher } from "@/components/ui/ColorSchemeSwitcher";
import { LanguageSwitcher } from "@/components/ui/LanguageSwitcher";
import { LinkButton } from "./LinkButton";
import { LOGIN_PATH, NAV_ITEMS, WHATSAPP_CONNECT_URL } from "./config";
import { scrollToSection } from "./scroll";

/** Липкая шапка. До md — только логотип, WhatsApp и «Вход для СТО» (без бургера); якоря появляются с md.
    showNav=false — на страницах документов: якорей лендинга там нет. */
export function LandingHeader({ showNav = true }: { showNav?: boolean }) {
  const { t } = useTranslation("landing");
  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-2 px-4 sm:px-6">
        <Link to="/" className="flex items-center gap-2 rounded-md text-lg font-semibold tracking-tight" aria-label={t("header.logoLabel")}>
          <span aria-hidden className="flex size-8 items-center justify-center rounded-md bg-brand text-brand-foreground">
            <CalendarClock className="size-5" />
          </span>
          {/* На самых узких экранах остаётся только значок: иначе шапка с выбором схемы не помещается в 360 px */}
          <span className="hidden min-[400px]:inline">AutoSlot</span>
        </Link>

        {showNav && (
          <nav aria-label={t("nav.label")} className="ml-6 hidden items-center gap-1 md:flex">
            {NAV_ITEMS.map((item) => (
              <a
                key={item.id}
                href={`#${item.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  scrollToSection(item.id);
                }}
                className="rounded-md px-3 py-2 text-[15px] font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground"
              >
                {t(`nav.${item.id}`)}
              </a>
            ))}
          </nav>
        )}

        <div className="ml-auto flex items-center gap-2">
          <a
            href={WHATSAPP_CONNECT_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("header.whatsappLabel")}
            data-cta="header-whatsapp"
            className="flex size-11 items-center justify-center gap-2 rounded-full border border-[#25D366]/50 bg-surface text-[#128C7E] transition hover:bg-[#25D366]/10 active:scale-95 lg:w-auto lg:px-4"
          >
            <WhatsAppIcon className="size-5" />
            <span className="hidden text-[15px] font-medium lg:inline">WhatsApp</span>
          </a>
          <LinkButton href={LOGIN_PATH} variant="outline" size="md" className="px-3 sm:px-4">
            {t("header.login")}
          </LinkButton>
          <LanguageSwitcher variant="compact" />
          <ColorSchemeSwitcher className="size-11 rounded-full border border-border bg-surface" />
        </div>
      </div>
    </header>
  );
}
