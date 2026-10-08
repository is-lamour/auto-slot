/* Ключ суперадмина живёт только в sessionStorage: закрыли вкладку — ключ забыт. */
const KEY = "autoslot:superadmin:key";

export function getSuperadminKey(): string {
  try {
    return sessionStorage.getItem(KEY) ?? "";
  } catch {
    return ""; // приватный режим / заблокированное хранилище
  }
}

export function setSuperadminKey(key: string) {
  try {
    if (key) sessionStorage.setItem(KEY, key);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* без хранилища ключ придётся вводить заново */
  }
}

/** Ключ из backend (DEV_SUPERADMIN_KEY): действует только при APP_ENV=dev, ALLOW_DEV_SUPERADMIN=true и ADMIN_BASE_URL на localhost. */
export const DEV_SUPERADMIN_KEY = "dev-superadmin-secret-key-123456";
