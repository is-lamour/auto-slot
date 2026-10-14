import { useId } from "react";
import { Field, Input } from "@/components/ui/Field";
import { ALL_PERMISSIONS, PRESET_MANAGER, PRESET_MASTER } from "@/lib/adminAccess";
import { useTa } from "@/lib/useTa";
import { cn } from "@/lib/cn";
import type { PermissionCode } from "@/types";

interface Props {
  title: string;
  onTitle: (v: string) => void;
  permissions: PermissionCode[];
  onPermissions: (v: PermissionCode[]) => void;
  /** Что вправе выдавать тот, кто настраивает: владелец — всё, остальные — только свои права */
  allowed: readonly PermissionCode[];
  error?: string;
}

const inOrder = (set: Iterable<PermissionCode>) => ALL_PERMISSIONS.filter((p) => new Set(set).has(p));

/** Должность, быстрые шаблоны и чекбоксы прав. Шаблон в один клик расставляет галочки, дальше их можно донастроить. */
export function PermissionPicker({ title, onTitle, permissions, onPermissions, allowed, error }: Props) {
  const ta = useTa();
  const t = ta.team;
  const groupId = useId();
  const chosen = new Set(permissions);
  const canGrant = (p: PermissionCode) => allowed.includes(p);

  const applyPreset = (preset: readonly PermissionCode[]) => onPermissions(inOrder(preset.filter(canGrant)));
  const toggle = (p: PermissionCode) => {
    const next = new Set(chosen);
    if (next.has(p)) next.delete(p);
    else next.add(p);
    onPermissions(inOrder(next));
  };
  const isPreset = (preset: readonly PermissionCode[]) => {
    const want = inOrder(preset.filter(canGrant));
    return want.length === permissions.length && want.every((p, i) => p === permissions[i]);
  };

  return (
    <div className="space-y-4">
      <Field label={t.position} aside={ta.common.optional}>
        {({ id }) => (
          <Input
            id={id}
            maxLength={100}
            autoComplete="off"
            placeholder={t.positionPlaceholder}
            value={title}
            onChange={(e) => onTitle(e.target.value)}
          />
        )}
      </Field>

      <div className="space-y-2" role="group" aria-label={t.presets}>
        <p className="text-sm font-medium">{t.presets}</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          {(
            [
              [t.presetManager, PRESET_MANAGER],
              [t.presetMaster, PRESET_MASTER],
            ] as const
          ).map(([label, preset]) => (
            <button
              key={label}
              type="button"
              aria-pressed={isPreset(preset)}
              onClick={() => applyPreset(preset)}
              className={cn(
                "h-11 flex-1 rounded-lg border px-3 text-[15px] font-medium transition-colors",
                isPreset(preset) ? "border-foreground bg-brand text-brand-foreground" : "border-border bg-surface hover:bg-muted",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <fieldset aria-describedby={`${groupId}-hint`} className="space-y-1">
        <legend className="text-sm font-medium">{t.permissionsLabel}</legend>
        <p id={`${groupId}-hint`} className="mb-2 text-sm text-muted-foreground">
          {t.permissionsHint}
        </p>
        <ul className="space-y-1">
          {ALL_PERMISSIONS.map((p) => {
            const disabled = !canGrant(p);
            return (
              <li key={p}>
                <label className={cn("flex cursor-pointer items-start gap-3 rounded-lg px-2 py-1.5", disabled && "opacity-50")}>
                  <input
                    type="checkbox"
                    checked={chosen.has(p)}
                    disabled={disabled}
                    onChange={() => toggle(p)}
                    className="mt-1 size-5 shrink-0 accent-[hsl(var(--brand))]"
                  />
                  <span>
                    <span className="block text-[15px] font-medium">{t.perm[p].label}</span>
                    <span className="block text-sm text-muted-foreground">{t.perm[p].hint}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        {error && <p className="text-sm text-danger">{error}</p>}
      </fieldset>
    </div>
  );
}
