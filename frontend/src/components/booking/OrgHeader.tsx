import { useTranslation } from "react-i18next";
import { Skeleton } from "@/components/ui/Skeleton";
import type { OrganizationPublic } from "@/types";
import { AddressLink } from "./AddressLink";
import { ContactIcons } from "./ContactIcons";
import { OrgBanner, OrgLogo } from "./OrgBranding";

export function OrgHeader({ org }: { org: OrganizationPublic }) {
  return (
    <header className="pb-5 pt-4">
      <OrgBanner src={org.theme?.bannerUrl} />
      {/* Логотип «въезжает» на баннер; справа — быстрые контакты */}
      <div className="relative -mt-9 flex items-end justify-between gap-3 px-3">
        <div className="flex min-h-[3.75rem] min-w-[3.75rem] items-center justify-center rounded-2xl bg-surface p-2 shadow-card ring-1 ring-border">
          <OrgLogo src={org.theme?.logoUrl} name={org.name} />
        </div>
        <ContactIcons org={org} className="justify-end pb-0.5" />
      </div>
      <div className="mt-3 min-w-0 px-1">
        <h1 className="text-balance text-[1.7rem] font-semibold leading-tight tracking-tight">{org.name}</h1>
        <AddressLink address={org.address} city={org.city} className="mt-1.5 text-sm text-muted-foreground" />
      </div>
    </header>
  );
}

export function OrgHeaderSkeleton() {
  const { t } = useTranslation("common");
  return (
  <div className="space-y-3 pb-4 pt-4" aria-busy="true" aria-label={t("loading")}>
    <Skeleton className="h-32" />
    <Skeleton className="h-8 w-3/5" />
    <Skeleton className="h-4 w-4/5" />
  </div>
  );
}
