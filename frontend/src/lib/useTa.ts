import { getTa, type Ta } from "@/lib/adminStrings";
import { useLanguage } from "@/lib/useLanguage";

/** Тексты кабинета на языке интерфейса; компонент перерисуется при смене языка. */
export function useTa(): Ta {
  return getTa(useLanguage().language);
}
