import { useTranslation } from "react-i18next";
import { Spinner } from "@/components/ui/Spinner";

/** Заглушка, пока грузится чанк страницы (React.lazy). Цвета — токены темы, поэтому одинаково видна
    в светлой и тёмной схеме. Спиннер показывается с задержкой: на быстрой сети он не мелькает. */
export function RouteLoadingSpinner() {
  const { t } = useTranslation("common");
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={t("loading")}
      data-testid="route-loading"
      className="flex min-h-dvh items-center justify-center text-muted-foreground"
    >
      <span className="animate-delayed-in">
        <Spinner className="size-6" />
      </span>
    </div>
  );
}
