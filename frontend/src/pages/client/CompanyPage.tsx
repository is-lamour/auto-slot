import { MapPin, Phone, RotateCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ApiError } from "@/api/client";
import { getCompany } from "@/api/public";
import { ClientTopBar } from "@/components/booking/ClientTopBar";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { formatPhoneDisplay } from "@/lib/format";
import { translate } from "@/i18n";
import { localizeApiError } from "@/lib/apiErrors";
import type { CompanyPublic } from "@/types";

type State = { status: "loading" } | { status: "ready"; company: CompanyPublic } | { status: "error"; error: ApiError };

/** Витрина сети: карточки филиалов. Тап ведёт на обычную страницу записи именно этого филиала. */
export default function CompanyPage({ slug }: { slug: string }) {
  const { t } = useTranslation(["client", "common"]);
  const [state, setState] = useState<State>({ status: "loading" });
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    let alive = true;
    setState({ status: "loading" });
    getCompany(slug)
      .then((company) => alive && setState({ status: "ready", company }))
      .catch(
        (e) =>
          alive &&
          setState({ status: "error", error: e instanceof ApiError ? e : new ApiError(0, "unknown", translate("errors.loadPage", { ns: "client" })) }),
      );
    return () => {
      alive = false;
    };
  }, [slug, nonce]);

  useEffect(() => {
    if (state.status === "ready") document.title = t("booking.title", { org: state.company.name });
  }, [state, t]);

  return (
    <div className="client-ui min-h-dvh">
      <div className="mx-auto flex min-h-dvh w-full max-w-[30rem] flex-col px-4 pb-8">
        <ClientTopBar className="pb-4" />
        {state.status === "loading" && (
          <div className="space-y-3" aria-busy="true" aria-label={t("common:loading")}>
            <Skeleton className="h-9 w-3/5" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </div>
        )}

        {state.status === "error" &&
          (state.error.status === 404 ? (
            <div className="flex flex-1 flex-col justify-center gap-4 pb-16">
              <h1 className="text-2xl font-semibold tracking-tight">{t("errors.notFoundTitle")}</h1>
              <p className="text-muted-foreground">{t("errors.notFoundText")}</p>
            </div>
          ) : (
            <div className="flex flex-1 flex-col justify-center gap-4 pb-16">
              <Alert>{localizeApiError(state.error)}</Alert>
              <Button variant="outline" onClick={reload}>
                <RotateCw className="size-4" aria-hidden />
                {t("retry")}
              </Button>
            </div>
          ))}

        {state.status === "ready" && (
          <main className="space-y-5">
            <header className="space-y-1">
              <h1 className="text-balance text-[1.7rem] font-semibold leading-tight tracking-tight">{state.company.name}</h1>
              <p className="text-muted-foreground">{t("company.pick")}</p>
            </header>
            <ul aria-label={t("company.branchesLabel")} className="space-y-3">
              {state.company.branches.map((b) => (
                <li key={b.slug}>
                  <Link
                    to={`/b/${encodeURIComponent(b.slug)}`}
                    state={{ fromCompany: slug }}
                    className="block rounded-2xl bg-surface p-4 shadow-card ring-1 ring-border transition-transform hover:-translate-y-px active:scale-[0.99]"
                  >
                    <span className="block text-lg font-semibold leading-snug">{b.name}</span>
                    <span className="mt-1.5 flex items-start gap-2 text-sm text-muted-foreground">
                      <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
                      <span>
                        {b.address}, {b.city}
                      </span>
                    </span>
                    <span className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
                      <Phone className="size-4 shrink-0" aria-hidden />
                      {formatPhoneDisplay(b.phone)}
                    </span>
                    {!b.online_booking && (
                      <span className="mt-2 inline-block rounded-sm bg-muted px-2 py-0.5 text-xs font-medium">
                        {t("company.closed")}
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
            <p className="text-sm text-muted-foreground">{t("company.hint")}</p>
          </main>
        )}
      </div>
    </div>
  );
}
