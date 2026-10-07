import { Skeleton } from "@/components/ui/Skeleton";
import type { OrganizationPublic } from "@/types";
import { AddressLink } from "./AddressLink";
import { ContactIcons } from "./ContactIcons";
import { OrgBanner, OrgLogo } from "./OrgBranding";

export function OrgHeader({ org }: { org: OrganizationPublic }) {
  return (
    <header className="pb-4 pt-4">
      <OrgBanner src={org.theme?.bannerUrl} />
      <div className="mt-4 flex min-w-0 items-start gap-3">
        <OrgLogo src={org.theme?.logoUrl} name={org.name} />
        <div className="min-w-0">
          <h1 className="text-balance text-[1.65rem] font-semibold leading-tight tracking-tight">{org.name}</h1>
          <AddressLink address={org.address} city={org.city} className="mt-1.5 text-sm text-muted-foreground" />
        </div>
      </div>
      <ContactIcons org={org} className="mt-3" />
    </header>
  );
}

export const OrgHeaderSkeleton = () => (
  <div className="space-y-3 pb-4 pt-4" aria-busy="true" aria-label="Загрузка">
    <Skeleton className="h-28" />
    <Skeleton className="h-8 w-3/5" />
    <Skeleton className="h-4 w-4/5" />
  </div>
);
