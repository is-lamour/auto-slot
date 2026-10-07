/* Загрузка логотипа и баннера: файл → уменьшенная картинка → data-URL, который backend хранит в БД.
   Лимиты совпадают с backend/app/schemas/admin_config.py (png/jpeg/webp, до 400 КБ после декодирования). */

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const MAX_SOURCE_BYTES = 10 * 1024 * 1024; // исходный файл с телефона может быть большим — его всё равно уменьшаем
export const MAX_RESULT_BYTES = 380 * 1024; // запас до серверных 400 КБ

export type ImageKind = "logo" | "banner";
export type ImageErrorCode = "type" | "size" | "failed";

export class ImageError extends Error {
  constructor(public code: ImageErrorCode) {
    super(code);
  }
}

const BOX: Record<ImageKind, { w: number; h: number }> = {
  logo: { w: 256, h: 256 }, // вписываем, пропорции сохраняются
  banner: { w: 1200, h: 400 }, // обрезаем по центру до 3:1
};

/** Подходит ли значение для <img src>: https-ссылка (старые данные) или загруженный data-URL. */
export const isImageSrc = (v: string | null | undefined): v is string =>
  !!v && (/^https:\/\/[^\s"'<>]+$/.test(v) || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(v));

export const dataUrlBytes = (url: string) => Math.floor(((url.length - url.indexOf(",") - 1) * 3) / 4);

async function load(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") return createImageBitmap(file);
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("decode"));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

function encode(canvas: HTMLCanvasElement, kind: ImageKind): string | null {
  // Логотипу нужна прозрачность — пробуем PNG; если тяжёлый или баннер — WebP/JPEG с понижением качества
  const attempts: [string, number?][] =
    kind === "logo"
      ? [["image/png"], ["image/webp", 0.9], ["image/jpeg", 0.85]]
      : [["image/webp", 0.85], ["image/jpeg", 0.85], ["image/jpeg", 0.7], ["image/jpeg", 0.55]];
  for (const [type, quality] of attempts) {
    const url = canvas.toDataURL(type, quality);
    // Браузер без поддержки формата молча отдаёт PNG — такой результат проверяем по факту
    if (IMAGE_TYPES.some((t) => url.startsWith(`data:${t};base64,`)) && dataUrlBytes(url) <= MAX_RESULT_BYTES) return url;
  }
  return null;
}

export async function fileToDataUrl(file: File, kind: ImageKind): Promise<string> {
  if (!IMAGE_TYPES.includes(file.type)) throw new ImageError("type");
  if (file.size > MAX_SOURCE_BYTES) throw new ImageError("size");

  let source: ImageBitmap | HTMLImageElement;
  try {
    source = await load(file);
  } catch {
    throw new ImageError("failed");
  }
  const sw = "naturalWidth" in source ? source.naturalWidth : source.width;
  const sh = "naturalHeight" in source ? source.naturalHeight : source.height;
  if (!sw || !sh) throw new ImageError("failed");

  const { w: maxW, h: maxH } = BOX[kind];
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ImageError("failed");

  if (kind === "logo") {
    const scale = Math.min(1, maxW / sw, maxH / sh); // маленькие картинки не растягиваем
    canvas.width = Math.max(1, Math.round(sw * scale));
    canvas.height = Math.max(1, Math.round(sh * scale));
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  } else {
    // cover: берём центральную полосу исходника с пропорциями 3:1 и сжимаем до 1200×400 (меньше — оставляем как есть)
    const ratio = maxW / maxH;
    const cropW = sw / sh > ratio ? sh * ratio : sw;
    const cropH = sw / sh > ratio ? sh : sw / ratio;
    const scale = Math.min(1, maxW / cropW);
    canvas.width = Math.max(1, Math.round(cropW * scale));
    canvas.height = Math.max(1, Math.round(cropH * scale));
    ctx.fillStyle = "#fff"; // JPEG не хранит прозрачность
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, (sw - cropW) / 2, (sh - cropH) / 2, cropW, cropH, 0, 0, canvas.width, canvas.height);
  }
  if ("close" in source) source.close();

  const url = encode(canvas, kind);
  if (!url) throw new ImageError("failed");
  return url;
}
