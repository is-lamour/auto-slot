const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? "";

export class ApiError extends Error {
  constructor(
    public status: number, // 0 — сеть недоступна
    public code: string,
    message: string,
    /** Ошибки по полям формы (422 от валидатора) */
    public fieldErrors: Record<string, string> = {},
    public retryAfter?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const cleanPydantic = (msg: string) => msg.replace(/^Value error,\s*/i, "");

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/api/v1${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...init.headers },
    });
  } catch {
    throw new ApiError(0, "network", "Нет связи с сервером. Проверьте интернет и повторите");
  }

  if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;

  let body: { detail?: unknown; code?: string } = {};
  try {
    body = await res.json();
  } catch {
    /* тело не JSON — оставим общее сообщение */
  }

  const retryAfter = Number(res.headers.get("retry-after")) || undefined;

  // Ошибки валидации FastAPI: detail — массив {loc, msg}
  if (Array.isArray(body.detail)) {
    const fieldErrors: Record<string, string> = {};
    for (const item of body.detail as { loc?: unknown[]; msg?: string }[]) {
      const field = String(item.loc?.[item.loc.length - 1] ?? "");
      if (field && item.msg && !fieldErrors[field]) fieldErrors[field] = cleanPydantic(item.msg);
    }
    throw new ApiError(res.status, "validation", "Проверьте заполненные поля", fieldErrors);
  }

  const detail = typeof body.detail === "string" ? body.detail : "Что-то пошло не так. Повторите попытку";
  throw new ApiError(res.status, body.code ?? `http_${res.status}`, detail, {}, retryAfter);
}
