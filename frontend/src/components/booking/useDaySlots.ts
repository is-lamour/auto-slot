import { useEffect, useState } from "react";
import { getSlots, peekSlots } from "@/api/public";
import { ApiError } from "@/api/client";
import type { ISODate } from "@/types";

export type DayState =
  | { status: "loading" }
  | { status: "ready"; slots: string[] }
  | { status: "error"; error: ApiError };

const CONCURRENCY = 3;

/** Загружает свободное время сразу по нескольким датам (ограниченным числом параллельных запросов). */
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

    const queue = [...todo];
    const worker = async () => {
      for (let d = queue.shift(); d !== undefined; d = queue.shift()) {
        let state: DayState;
        try {
          state = { status: "ready", slots: await getSlots(slug, serviceId, d) };
        } catch (e) {
          state = { status: "error", error: e instanceof ApiError ? e : new ApiError(0, "unknown", "Не удалось загрузить время") };
        }
        if (cancelled) return;
        setFetched((prev) => ({ ...prev, [`${serviceId}|${d}`]: state }));
      }
    };
    void Promise.all(Array.from({ length: Math.min(CONCURRENCY, todo.length) }, worker));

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
