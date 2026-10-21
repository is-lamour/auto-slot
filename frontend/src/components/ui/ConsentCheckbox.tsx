import { useId, type ReactNode } from "react";

interface Props {
  name: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  error?: string;
  /** Текст согласия; ссылки внутри открываются в новой вкладке, чтобы не потерять заполненную форму */
  children: ReactNode;
}

/** Галочка согласия на обработку персональных данных. Не отмечена по умолчанию — согласие даётся действием. */
export function ConsentCheckbox({ name, checked, onChange, error, children }: Props) {
  const id = useId();
  return (
    <div>
      <label className="flex cursor-pointer items-start gap-3 text-sm leading-snug">
        <input
          type="checkbox"
          name={name}
          className="mt-0.5 size-5 shrink-0 cursor-pointer accent-brand"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : undefined}
        />
        <span>{children}</span>
      </label>
      {error && (
        <p id={`${id}-err`} className="mt-1.5 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/** Ссылка на документ внутри текста согласия */
export function ConsentLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium underline underline-offset-2">
      {children}
    </a>
  );
}
