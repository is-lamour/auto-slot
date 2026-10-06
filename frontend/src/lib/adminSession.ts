/* JWT мастера хранится в localStorage: сессия переживает перезагрузку вкладки.
   Любое изменение (вход, выход, 401 от API, другая вкладка) рассылается подписчикам. */
const KEY = "autoslot:admin:token";
const listeners = new Set<() => void>();

export function getToken(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null; // приватный режим / заблокированное хранилище
  }
}

const notify = () => listeners.forEach((l) => l());

export function setToken(token: string) {
  try {
    localStorage.setItem(KEY, token);
  } catch {
    /* без хранилища сессия не сохранится — вход придётся повторить */
  }
  notify();
}

export function clearToken() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* см. выше */
  }
  notify();
}

export function subscribeToken(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) listener(); // выход/вход в соседней вкладке
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}
