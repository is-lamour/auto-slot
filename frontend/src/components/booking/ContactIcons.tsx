import { Globe, Phone } from "lucide-react";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { type ContactLink, contactLinks } from "@/lib/contacts";
import type { OrganizationPublic } from "@/types";

/* Брендовых иконок в lucide-react нет — рисуем WhatsApp и Instagram сами. */
export const WhatsAppIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
    <path d="M12.04 2a9.9 9.9 0 0 0-8.5 14.95L2 22l5.2-1.36A9.9 9.9 0 1 0 12.04 2Zm0 18.1a8.2 8.2 0 0 1-4.18-1.14l-.3-.18-3.08.8.82-3-.2-.31a8.2 8.2 0 1 1 6.94 3.83Zm4.5-6.14c-.25-.12-1.46-.72-1.69-.8-.23-.08-.39-.12-.56.13-.16.25-.64.8-.78.97-.14.16-.29.18-.54.06-.25-.12-1.04-.38-1.98-1.22-.73-.65-1.23-1.46-1.37-1.7-.14-.25-.02-.38.1-.5.11-.11.25-.29.37-.43.12-.15.16-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.4-.41-.56-.42h-.47c-.16 0-.43.06-.65.31-.23.25-.86.84-.86 2.05 0 1.2.88 2.37 1 2.54.12.16 1.72 2.63 4.17 3.69.58.25 1.04.4 1.4.51.59.19 1.12.16 1.54.1.47-.07 1.46-.6 1.66-1.17.2-.58.2-1.07.14-1.18-.06-.1-.23-.16-.48-.29Z" />
  </svg>
);

const InstagramIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
    <rect x="3" y="3" width="18" height="18" rx="5" />
    <circle cx="12" cy="12" r="4" />
    <circle cx="17.5" cy="6.5" r="0.6" fill="currentColor" />
  </svg>
);

const ICONS: Record<ContactLink["id"], (p: { className?: string }) => ReactElement> = {
  call: ({ className }) => <Phone className={className} aria-hidden />,
  extra_phone: ({ className }) => <Phone className={className} aria-hidden />,
  whatsapp: WhatsAppIcon,
  instagram: InstagramIcon,
  website: ({ className }) => <Globe className={className} aria-hidden />,
};

/** Компактный ряд круглых кнопок-иконок для всех заполненных контактов СТО. */
export function ContactIcons({ org, className }: { org: OrganizationPublic; className?: string }) {
  const { t, i18n } = useTranslation("common");
  const links = contactLinks(org, org.name, i18n.language === "kk" ? "kk" : "ru");
  return (
    <nav aria-label={t("contacts.label")} className={cn("flex flex-wrap items-center gap-2", className)}>
      {links.map((l) => {
        const Icon = ICONS[l.id];
        const external = l.href.startsWith("http");
        return (
          <a
            key={l.id}
            href={l.href}
            aria-label={l.label}
            title={l.label}
            data-contact={l.id}
            {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
            className={cn(
              "relative flex size-11 shrink-0 items-center justify-center rounded-full border border-border bg-surface shadow-card transition duration-200 hover:-translate-y-0.5 hover:bg-muted active:scale-95",
              l.id === "whatsapp" && "border-[#25D366]/50 text-[#128C7E] hover:bg-[#25D366]/10",
            )}
          >
            <Icon className="size-[18px]" />
            {l.id === "extra_phone" && (
              <span aria-hidden className="absolute -right-0.5 -top-0.5 flex size-4 items-center justify-center rounded-full bg-foreground text-[10px] font-semibold text-background">
                2
              </span>
            )}
          </a>
        );
      })}
    </nav>
  );
}
