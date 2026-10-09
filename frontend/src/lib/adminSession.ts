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
    localStorage.removeItem(BRANCH_KEY); // чужой выбор филиала не должен достаться следующему входу
  } catch {
    /* см. выше */
  }
  notify();
}

/* Активный филиал владельца сети. Хранится отдельно от токена и уходит заголовком X-Organization-Id;
   сервер сам проверяет, что филиал принадлежит сети, а чужой выбор отвечает 403. */
const BRANCH_KEY = "autoslot:admin:branch";

export function getBranch(): string | null {
  try {
    return localStorage.getItem(BRANCH_KEY);
  } catch {
    return null;
  }
}

export function setBranch(id: string | null) {
  try {
    if (id) localStorage.setItem(BRANCH_KEY, id);
    else localStorage.removeItem(BRANCH_KEY);
  } catch {
    /* без хранилища выбор не запомнится: после перезагрузки откроется первый филиал */
  }
  notify();
}

export function subscribeToken(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY || e.key === BRANCH_KEY || e.key === null) listener(); // выход/вход в соседней вкладке
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}
