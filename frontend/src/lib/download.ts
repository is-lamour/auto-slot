/** Сколько держать object URL после клика: браузер успевает начать скачивание, память потом освобождается. */
export const REVOKE_DELAY_MS = 60_000;

/** Сохраняет Blob файлом: временная ссылка с download и программный клик. URL отзывается с задержкой —
    при немедленном revoke Safari и старые Chromium обрывают скачивание. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}
