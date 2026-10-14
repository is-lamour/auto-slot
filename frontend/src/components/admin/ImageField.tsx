import { useState } from "react";
import { Field } from "@/components/ui/Field";
import { Button } from "@/components/ui/Button";
import { useTa } from "@/lib/useTa";
import { cn } from "@/lib/cn";
import { fileToDataUrl, ImageError, IMAGE_TYPES, isImageSrc, type ImageKind } from "@/lib/image";


/** Загрузка картинки файлом (с телефона — из галереи/камеры): миниатюра, «Убрать», понятные ошибки. */
export function ImageField({
  kind,
  label,
  hint,
  value,
  error,
  onChange,
}: {
  kind: ImageKind;
  label: string;
  hint: string;
  value: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  const ta = useTa();
  const t = ta.settings;
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setLocalError(null);
    setBusy(true);
    try {
      onChange(await fileToDataUrl(file, kind));
    } catch (e) {
      setLocalError(t.imageErrors[e instanceof ImageError ? e.code : "failed"]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Field label={label} aside={ta.common.optional} hint={hint} error={localError ?? error}>
      {({ id, describedBy, invalid }) => (
        <div className="space-y-2">
          {isImageSrc(value) ? (
            <img
              src={value}
              alt={t.imagePreview(label)}
              className={cn(
                "rounded-lg border border-border bg-surface",
                kind === "logo" ? "h-16 w-auto max-w-[8rem] object-contain p-1" : "h-24 w-full object-cover",
              )}
            />
          ) : (
            <p className="text-sm text-muted-foreground">{t.imageDefault}</p>
          )}
          <div className="flex items-center gap-2">
            <input
              id={id}
              type="file"
              accept={IMAGE_TYPES.join(",")}
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
              disabled={busy}
              onChange={(e) => {
                void pick(e.target.files?.[0]);
                e.target.value = ""; // тот же файл можно выбрать повторно
              }}
              className="min-w-0 flex-1 text-sm file:mr-3 file:h-11 file:cursor-pointer file:rounded-lg file:border file:border-border file:bg-surface file:px-4 file:text-[15px] file:font-medium hover:file:bg-muted"
            />
            {value && (
              <Button size="md" variant="ghost" disabled={busy} onClick={() => onChange("")}>
                {t.imageRemove}
              </Button>
            )}
          </div>
          {busy && <p role="status" className="text-sm text-muted-foreground">{t.imageProcessing}</p>}
        </div>
      )}
    </Field>
  );
}
