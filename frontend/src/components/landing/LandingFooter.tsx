import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { LEGAL_PATHS, type LegalDocId } from "@/legal/paths";
import { LOGIN_PATH } from "./config";

const DOCS: LegalDocId[] = ["offer", "privacy", "consent"];

export function LandingFooter() {
  const { t } = useTranslation("landing");
  return (
    <footer className="border-t border-border py-8 pb-[calc(2rem+env(safe-area-inset-bottom))]">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 text-sm text-muted-foreground sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} AutoSlot · {t("footer.location")}</p>
          <nav aria-label={t("footer.navLabel")}>
            <Link to={LOGIN_PATH} className="font-medium text-foreground underline-offset-4 hover:underline">
              {t("footer.login")}
            </Link>
          </nav>
        </div>
        <nav aria-label={t("footer.docsLabel")} className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:gap-x-6">
          {DOCS.map((d) => (
            <Link key={d} to={LEGAL_PATHS[d]} className="underline-offset-4 hover:text-foreground hover:underline">
              {t(`footer.${d}`)}
            </Link>
          ))}
        </nav>
      </div>
    </footer>
  );
}
