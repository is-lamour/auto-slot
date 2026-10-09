import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";

interface Props {
  title: string;
  description: string;
  buttonLabel: string;
  onClick: () => void;
  /** Задана — кнопка заблокирована, а причина написана рядом (иначе её не видно на телефоне: нет hover) */
  disabledReason?: string;
}

/** Блок «Опасная зона» внизу окна правки: удаление отделено от обычных полей и кнопки «Сохранить». */
export function DangerZone({ title, description, buttonLabel, onClick, disabledReason }: Props) {
  return (
    <section aria-label="Опасная зона" className="mt-6 space-y-3 rounded-lg border border-danger/40 p-3">
      <div className="space-y-1">
        <h3 className="text-sm font-semibold text-danger">{title}</h3>
        <p className="text-sm text-muted-foreground">{description}</p>
        {disabledReason && <p className="text-sm font-medium">{disabledReason}</p>}
      </div>
      <Button
        variant="outline"
        size="md"
        onClick={onClick}
        disabled={!!disabledReason}
        className="w-full border-danger/50 text-danger hover:bg-danger/10 sm:w-auto"
      >
        <Trash2 className="size-4" aria-hidden />
        {buttonLabel}
      </Button>
    </section>
  );
}
