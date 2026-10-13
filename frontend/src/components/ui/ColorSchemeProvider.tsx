import { useEffect, type ReactNode } from "react";
import { applyColorScheme, watchColorSchemeEnvironment } from "@/lib/colorScheme";
import { useColorScheme } from "@/lib/useColorScheme";

/** Держит документ в соответствии с выбором: атрибут data-color-scheme и theme-color; слушает тему ОС (при `system`)
    и изменения из других вкладок. Состояние глобально (один <html>, один localStorage), поэтому контекст не нужен:
    useColorScheme() читает то же хранилище из любого компонента. */
export function ColorSchemeProvider({ children }: { children: ReactNode }) {
  const { resolved } = useColorScheme();
  useEffect(() => applyColorScheme(resolved), [resolved]);
  useEffect(() => watchColorSchemeEnvironment(), []);
  return <>{children}</>;
}
