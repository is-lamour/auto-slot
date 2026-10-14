import { RotateCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ApiError } from "@/api/client";
import { cancelTicket, getTicket } from "@/api/public";
import { ClientTopBar } from "@/components/booking/ClientTopBar";
import { OrgHeader, OrgHeaderSkeleton } from "@/components/booking/OrgHeader";
import { Success } from "@/components/booking/Success";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { translate } from "@/i18n";
import { localizeApiError } from "@/lib/apiErrors";
import { removeTicket, saveTicket, ticketUrl } from "@/lib/tickets";
import { resolveTheme, themeStyle } from "@/lib/theme";
import { useColorScheme } from "@/lib/useColorScheme";
import { useTicketPolling } from "@/lib/useTicketPolling";
import type { BookingPublic } from "@/types";
import { useOrganization } from "./useOrganization";

type TicketState =
  | { status: "loading" }
  | { status: "ready"; booking: BookingPublic }
  | { status: "error"; error: ApiError };

const isActive = (b: BookingPublic) => b.status === "pending" || b.status === "confirmed";

/** Талон по секретной ссылке /b/:slug/t/:token — «личный кабинет» без регистрации. */
export default function TicketPage() {
  const { t } = useTranslation("client");
  const { slug = "", token = "" } = useParams();
  const navigate = useNavigate();
  const { state: orgState } = useOrganization(slug);
  const [ticket, setTicket] = useState<TicketState>({ status: "loading" });
  const [cancelError, setCancelError] = useState<string | null>(null);

  // Держим локальный список в актуальном состоянии: закрытые записи с главной страницы уходят
  const sync = useCallback(
    (booking: BookingPublic) => {
      if (isActive(booking))
        saveTicket(slug, {
          token,
          start_time: booking.start_time,
          end_time: booking.end_time,
          service_name: booking.service_name,
        });
      else removeTicket(slug, token);
    },
    [slug, token],
  );

  const load = useCallback(() => {
    setTicket({ status: "loading" });
    getTicket(slug, token)
      .then((booking) => {
        sync(booking);
        setTicket({ status: "ready", booking });
      })
      .catch((e) => {
        if (e instanceof ApiError && e.status === 404) removeTicket(slug, token);
        setTicket({ status: "error", error: e instanceof ApiError ? e : new ApiError(0, "unknown", translate("ticket.loadFailed", { ns: "client" })) });
      });
  }, [slug, token, sync]);

  useEffect(load, [load]);

  // Заявка ждёт мастера — статус на странице обновляется сам
  useTicketPolling(slug, token, ticket.status === "ready" ? ticket.booking.status : undefined, (booking) => {
    sync(booking);
    setTicket({ status: "ready", booking });
  });

  const org = orgState.status === "ready" ? orgState.org : null;
  useEffect(() => {
    if (org) document.title = t("ticket.pageTitle", { org: org.name });
  }, [org, t]);

  const doCancel = async () => {
    setCancelError(null);
    try {
      const booking = await cancelTicket(slug, token);
      sync(booking);
      setTicket({ status: "ready", booking });
    } catch (e) {
      setCancelError(e instanceof ApiError ? localizeApiError(e) : t("ticket.cancelFailed"));
    }
  };

  const { resolved: colorScheme } = useColorScheme();
  const rootStyle = themeStyle(resolveTheme(org?.theme, new URLSearchParams()), colorScheme);
  const notFound = ticket.status === "error" && ticket.error.status === 404;

  return (
    <div style={rootStyle} className="client-ui min-h-dvh">
      <div className="mx-auto flex min-h-dvh w-full max-w-[30rem] flex-col px-4">
        <ClientTopBar />
        {org ? <OrgHeader org={org} /> : <OrgHeaderSkeleton />}

        <main className="flex-1 pb-8">
          {ticket.status === "loading" && (
            <div className="space-y-2" aria-hidden>
              <Skeleton className="h-32" />
              <Skeleton className="h-40" />
            </div>
          )}

          {orgState.status === "error" && ticket.status !== "error" && <Alert>{localizeApiError(orgState.error)}</Alert>}

          {notFound && (
            <div className="space-y-4 pt-4">
              <h2 className="text-2xl font-semibold tracking-tight">{t("ticket.notFoundTitle")}</h2>
              <p className="text-muted-foreground">{t("ticket.notFoundText")}</p>
              <Link
                to={`/b/${encodeURIComponent(slug)}`}
                className="inline-flex h-12 w-full items-center justify-center rounded-lg bg-brand font-semibold text-brand-foreground"
              >
                {t("ticket.bookNew")}
              </Link>
            </div>
          )}

          {ticket.status === "error" && !notFound && (
            <div className="space-y-4">
              <Alert>{localizeApiError(ticket.error)}</Alert>
              <Button variant="outline" className="w-full" onClick={load}>
                <RotateCw className="size-4" aria-hidden />
                {t("retry")}
              </Button>
            </div>
          )}

          {ticket.status === "ready" && org && (
            <div className="space-y-4">
              {cancelError && <Alert>{cancelError}</Alert>}
              <Success
                booking={ticket.booking}
                timezone={org.timezone}
                currency={org.currency}
                city={org.city}
                linkUrl={isActive(ticket.booking) ? ticketUrl(slug, token) : undefined}
                onCancel={isActive(ticket.booking) ? doCancel : undefined}
                againLabel={isActive(ticket.booking) ? t("bookAgain") : t("ticket.bookNew")}
                onAgain={() => navigate(`/b/${encodeURIComponent(slug)}`)}
              />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
