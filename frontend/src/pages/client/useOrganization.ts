import { useCallback, useEffect, useState } from "react";
import { ApiError } from "@/api/client";
import { getOrganization } from "@/api/public";
import type { OrganizationPublic } from "@/types";

type State =
  | { status: "loading" }
  | { status: "ready"; org: OrganizationPublic }
  | { status: "error"; error: ApiError };

export function useOrganization(slug: string) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    getOrganization(slug)
      .then((org) => !cancelled && setState({ status: "ready", org }))
      .catch((e) => !cancelled && setState({ status: "error", error: e instanceof ApiError ? e : new ApiError(0, "unknown", "Не удалось загрузить страницу") }));
    return () => {
      cancelled = true;
    };
  }, [slug, nonce]);

  return { state, reload: useCallback(() => setNonce((n) => n + 1), []) };
}
