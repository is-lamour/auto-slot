import { useCallback, useEffect, useState } from "react";
import type { ApiError } from "@/api/client";

export type Resource<T> =
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "error"; error: ApiError };

/** Загрузка данных экрана с повтором. Устаревшие ответы отбрасываются. */
export function useResource<T>(fetcher: () => Promise<T>) {
  const [state, setState] = useState<Resource<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setState({ status: "loading" });
    fetcher()
      .then((data) => alive && setState({ status: "ready", data }))
      .catch((error: ApiError) => alive && setState({ status: "error", error }));
    return () => {
      alive = false;
    };
    // fetcher — стабильная функция из api/admin
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const setData = useCallback((updater: (prev: T) => T) => {
    setState((s) => (s.status === "ready" ? { status: "ready", data: updater(s.data) } : s));
  }, []);
  return { state, reload, setData };
}
