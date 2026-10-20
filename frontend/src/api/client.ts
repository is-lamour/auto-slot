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

async function send(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`${BASE}/api/v1${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...init.headers },
    });
  } catch {
    throw new ApiError(0, "network", "Нет связи с сервером. Проверьте интернет и повторите");
  }
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await send(path, init);
  if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;
  throw await toApiError(res);
}

/** Имя файла из Content-Disposition: filename* (RFC 5987, UTF-8) важнее запасного filename. */
export function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const encoded = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1].trim());
    } catch {
      /* битая кодировка — берём запасное имя */
    }
  }
  return /filename\s*=\s*"([^"]+)"/i.exec(header)?.[1] ?? /filename\s*=\s*([^;]+)/i.exec(header)?.[1]?.trim() ?? null;
}

/** Файл вместо JSON (выгрузка Excel): тело как Blob и имя из Content-Disposition. Ошибки — как у request. */
export async function requestFile(path: string, init: RequestInit = {}): Promise<{ blob: Blob; filename: string | null }> {
  const res = await send(path, init);
  if (!res.ok) throw await toApiError(res);
  return { blob: await res.blob(), filename: filenameFromDisposition(res.headers.get("content-disposition")) };
}

async function toApiError(res: Response): Promise<ApiError> {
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
    return new ApiError(res.status, "validation", "Проверьте заполненные поля", fieldErrors);
  }

  const detail = typeof body.detail === "string" ? body.detail : "Что-то пошло не так. Повторите попытку";
  return new ApiError(res.status, body.code ?? `http_${res.status}`, detail, {}, retryAfter);
}
