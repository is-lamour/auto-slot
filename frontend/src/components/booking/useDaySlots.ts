import { useEffect, useState } from "react";
import { getSlotsRange, peekSlots, SLOTS_RANGE_MAX } from "@/api/public";
import { ApiError } from "@/api/client";
import { translate } from "@/i18n";
import { addDays } from "@/lib/dates";
import type { ISODate } from "@/types";

export type DayState =
  | { status: "loading" }
  | { status: "ready"; slots: string[] }
  | { status: "error"; error: ApiError };

/** Дни подряд склеиваем в пачки (не длиннее недели): одна пачка — один запрос. */
export function chunkDates(dates: ISODate[], max = SLOTS_RANGE_MAX): ISODate[][] {
  const chunks: ISODate[][] = [];
  for (const d of [...dates].sort()) {
    const last = chunks[chunks.length - 1];
    if (last && last.length < max && addDays(last[last.length - 1], 1) === d) last.push(d);
    else chunks.push([d]);
  }
  return chunks;
}

/** Загружает свободное время сразу по нескольким датам: неделя ленты — один запрос. */
export function useDaySlots(slug: string, serviceId: string, dates: ISODate[]) {
  const [fetched, setFetched] = useState<Record<string, DayState>>({});
  const [reloadKey, setReloadKey] = useState(0);
  const k = (d: ISODate) => `${serviceId}|${d}`;

  useEffect(() => {
    let cancelled = false;
    const todo = dates.filter((d) => peekSlots(slug, serviceId, d) === undefined);
    if (todo.length === 0) return;

    setFetched((prev) => {
      const next = { ...prev };
      for (const d of todo) delete next[`${serviceId}|${d}`]; // сброс прошлых ошибок → снова loading
      return next;
    });

    for (const chunk of chunkDates(todo)) {
      getSlotsRange(slug, serviceId, chunk[0], chunk.length)
        .then((byDate): DayState[] => chunk.map((d) => ({ status: "ready", slots: byDate[d] ?? [] })))
        .catch((e): DayState[] => {
          const error = e instanceof ApiError ? e : new ApiError(0, "unknown", translate("time.loadFailed", { ns: "client" }));
          return chunk.map(() => ({ status: "error", error }));
        })
        .then((states) => {
          if (cancelled) return;
          setFetched((prev) => {
            const next = { ...prev };
            chunk.forEach((d, i) => (next[`${serviceId}|${d}`] = states[i]));
            return next;
          });
        });
    }

    return () => {
      cancelled = true;
    };
    // dates — новый массив на каждый рендер; ключом служит его содержимое
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, serviceId, dates.join(","), reloadKey]);

  const get = (d: ISODate): DayState => {
    const cached = peekSlots(slug, serviceId, d);
    if (cached) return { status: "ready", slots: cached };
    return fetched[k(d)] ?? { status: "loading" };
  };

  return { get, reload: () => setReloadKey((n) => n + 1) };
}
