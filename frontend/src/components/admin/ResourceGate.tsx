import type { ReactNode } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { useTa } from "@/lib/useTa";
import type { Resource } from "@/lib/useResource";

/** Скелетон / ошибка с «Повторить» / содержимое. 401 уже обработан слоем API (редирект на вход). */
export function ResourceGate<T>({
  state,
  onRetry,
  children,
}: {
  state: Resource<T>;
  onRetry: () => void;
  children: (data: T) => ReactNode;
}) {
  const ta = useTa();
  if (state.status === "loading")
    return (
      <div aria-busy="true" className="space-y-3">
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
      </div>
    );
  if (state.status === "error")
    return (
      <Alert
        action={
          <Button size="md" variant="outline" onClick={onRetry}>
            {ta.common.retry}
          </Button>
        }
      >
        {ta.common.loadFailed}: {state.error.message}
      </Alert>
    );
  return <>{children(state.data)}</>;
}

export function PageHeader({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <h1 className="text-xl font-semibold">{title}</h1>
      {action}
    </div>
  );
}
