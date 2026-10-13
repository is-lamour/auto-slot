import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** Общая рамка секции: якорь с отступом под липкую шапку и единая ширина контента. */
export function Section({
  id,
  className,
  innerClassName,
  children,
}: {
  id?: string;
  className?: string;
  innerClassName?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className={cn("scroll-mt-16 py-12 md:py-20", className)}>
      <div className={cn("mx-auto w-full max-w-6xl px-4 sm:px-6", innerClassName)}>{children}</div>
    </section>
  );
}

export function SectionHeading({ title, lead, id }: { title: string; lead?: string; id?: string }) {
  return (
    <div className="mb-8 max-w-2xl md:mb-12">
      <h2 id={id} className="text-2xl font-semibold tracking-tight md:text-4xl">
        {title}
      </h2>
      {lead && <p className="mt-3 text-base text-muted-foreground md:text-lg">{lead}</p>}
    </div>
  );
}
