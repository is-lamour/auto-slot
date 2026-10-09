/* Сессия мастера лежит в двух местах.
   • Постоянная (localStorage): обычный вход, переживает перезагрузку и общая для всех вкладок.
   • Вкладочная (sessionStorage): вход суперадмина «как владелец/СТО» (режим поддержки). Она живёт только в этой
     вкладке и НЕ трогает постоянную: владелец сети остаётся владельцем сети в остальных вкладках.
   Активна вкладочная, если она есть, иначе постоянная. Выбор филиала хранится рядом со своим токеном.
   Любое изменение (вход, выход, 401 от API, другая вкладка) рассылается подписчикам. */
export type SessionScope = "persistent" | "tab";

const KEY = "autoslot:admin:token";
const BRANCH_KEY = "autoslot:admin:branch";
const TAB_KEY = "autoslot:admin:tab-token";
const TAB_BRANCH_KEY = "autoslot:admin:tab-branch";
const listeners = new Set<() => void>();

const store = (scope: SessionScope): Storage => (scope === "tab" ? sessionStorage : localStorage);
const keys = (scope: SessionScope) => (scope === "tab" ? { token: TAB_KEY, branch: TAB_BRANCH_KEY } : { token: KEY, branch: BRANCH_KEY });

function read(scope: SessionScope, key: string): string | null {
  try {
    return store(scope).getItem(key);
  } catch {
    return null; // приватный режим / заблокированное хранилище
  }
}

function write(scope: SessionScope, key: string, value: string | null) {
  try {
    if (value === null) store(scope).removeItem(key);
    else store(scope).setItem(key, value);
  } catch {
    /* без хранилища сессия не сохранится — вход придётся повторить */
  }
}

const notify = () => listeners.forEach((l) => l());

/** Какая сессия сейчас действует в этой вкладке; null — не вошли. */
export function activeScope(): SessionScope | null {
  if (read("tab", TAB_KEY)) return "tab";
  if (read("persistent", KEY)) return "persistent";
  return null;
}

export function getToken(): string | null {
  return read("tab", TAB_KEY) ?? read("persistent", KEY);
}

/** Есть ли в браузере обычный (постоянный) вход — его нельзя затирать без спроса. */
export function hasPersistentToken(): boolean {
  return read("persistent", KEY) !== null;
}

export function setToken(token: string, scope: SessionScope = "persistent") {
  write(scope, keys(scope).token, token);
  // выбор филиала прежнего входа к новому токену не относится
  write(scope, keys(scope).branch, null);
  notify();
}

/** Выход. В режиме поддержки (вкладочная сессия) стирает только её: обычный вход браузера остаётся. */
export function clearToken() {
  const scope = activeScope() ?? "persistent";
  write(scope, keys(scope).token, null);
  write(scope, keys(scope).branch, null);
  notify();
}

/* Активный филиал владельца сети. Уходит заголовком X-Organization-Id; сервер сам проверяет, что филиал
   принадлежит сети, а чужой выбор отвечает 403. Токен при переключении не меняется. */
export function getBranch(): string | null {
  const scope = activeScope() ?? "persistent";
  return read(scope, keys(scope).branch);
}

export function setBranch(id: string | null) {
  const scope = activeScope() ?? "persistent";
  write(scope, keys(scope).branch, id);
  notify();
}

export function subscribeToken(listener: () => void) {
  listeners.add(listener);
  const watched = new Set([KEY, BRANCH_KEY]);
  const onStorage = (e: StorageEvent) => {
    // вкладочное хранилище чужих вкладок не видно; из соседних вкладок приходят только изменения постоянного
    if (e.key === null || watched.has(e.key)) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}
