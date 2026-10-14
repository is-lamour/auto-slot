import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Modal } from "@/components/admin/Modal";
import { formatClock, formatDateRelative, isoToDate, todayInTz } from "@/lib/dates";
import i18n, { currentLanguage } from "@/i18n";
import type { Language } from "@/lib/language";
import { ticketPath, type StoredTicket } from "@/lib/tickets";

/** «завтра в 09:30» — для плашки; «Завтра, 09:30» в списке получается тем же словом с заглавной. */
export const ticketWhen = (ticket: StoredTicket, timezone: string, lang: Language = currentLanguage()) =>
  i18n.t("ticket.when", {
    ns: "client",
    lng: lang,
    date: formatDateRelative(isoToDate(ticket.start_time, timezone), todayInTz(timezone), lang).toLowerCase(),
    time: formatClock(ticket.start_time, timezone, lang),
  });

/** Шторка со всеми активными записями водителя на этом устройстве; каждая ведёт на свой талон. */
export function TicketsSheet({
  slug,
  timezone,
  tickets,
  onClose,
}: {
  slug: string;
  timezone: string;
  tickets: StoredTicket[];
  onClose: () => void;
}) {
  const { t } = useTranslation("client");
  return (
    <Modal title={t("ticket.listTitle")} onClose={onClose}>
      <p className="mb-3 text-sm text-muted-foreground">{t("ticket.listHint")}</p>
      <ul role="list" className="overflow-hidden rounded-lg border border-border bg-surface">
        {tickets.map((x) => (
          <li key={x.token} className="border-b border-border last:border-b-0">
            <Link
              to={ticketPath(slug, x.token)}
              onClick={onClose}
              className="flex items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-muted"
            >
              <span className="min-w-0">
                <span className="block font-medium first-letter:uppercase">{ticketWhen(x, timezone)}</span>
                <span className="block truncate text-sm text-muted-foreground">{x.service_name}</span>
              </span>
              <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
