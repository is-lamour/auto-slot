import { MapPin, Phone } from "lucide-react";
import { Skeleton } from "@/components/ui/Skeleton";
import type { OrganizationPublic } from "@/types";

export function OrgHeader({ org }: { org: OrganizationPublic }) {
  return (
    <header className="flex items-start justify-between gap-4 pb-4 pt-6">
      <div className="min-w-0">
        {org.theme?.logoUrl && (
          <img src={org.theme.logoUrl} alt="" className="mb-3 h-8 w-auto max-w-[8rem] object-contain object-left" />
        )}
        <h1 className="text-balance text-[1.65rem] font-semibold leading-tight tracking-tight">{org.name}</h1>
        <p className="mt-1.5 flex items-start gap-1.5 text-sm text-muted-foreground">
          <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{org.address}</span>
        </p>
      </div>
      <a
        href={`tel:${org.phone}`}
        aria-label={`Позвонить в ${org.name}`}
        className="flex size-11 shrink-0 items-center justify-center rounded-full border border-border bg-surface transition-colors hover:bg-muted"
      >
        <Phone className="size-[18px]" aria-hidden />
      </a>
    </header>
  );
}

export const OrgHeaderSkeleton = () => (
  <div className="space-y-3 pb-4 pt-6" aria-busy="true" aria-label="Загрузка">
    <Skeleton className="h-8 w-3/5" />
    <Skeleton className="h-4 w-4/5" />
  </div>
);
