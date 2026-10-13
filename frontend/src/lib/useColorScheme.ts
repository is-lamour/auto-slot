import { useSyncExternalStore } from "react";
import {
  SERVER_SNAPSHOT,
  getColorSchemeSnapshot,
  setStoredColorScheme,
  subscribeColorScheme,
  type ColorScheme,
  type ResolvedColorScheme,
} from "./colorScheme";

/** Выбор пользователя (`colorScheme`) и то, что реально показано (`resolved`: light | dark).
    Работает и без ColorSchemeProvider — тогда документ красит блокирующий init-скрипт, а Provider добавляет реакцию на ОС. */
export function useColorScheme(): {
  colorScheme: ColorScheme;
  resolved: ResolvedColorScheme;
  setColorScheme: (scheme: ColorScheme) => void;
} {
  const { colorScheme, resolved } = useSyncExternalStore(subscribeColorScheme, getColorSchemeSnapshot, () => SERVER_SNAPSHOT);
  return { colorScheme, resolved, setColorScheme: setStoredColorScheme };
}
