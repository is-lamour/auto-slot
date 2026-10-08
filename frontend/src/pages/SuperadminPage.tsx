import { KeyRound, LogIn, Plus, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { createLoginLink, listOrganizations } from "@/api/superadmin";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { CreateOrgModal } from "@/components/superadmin/CreateOrgModal";
import { LinksModal } from "@/components/superadmin/LinksModal";
import { CopyButton, describeError } from "@/components/superadmin/shared";
import { cn } from "@/lib/cn";
import { formatPhoneDisplay } from "@/lib/format";
import { DEV_SUPERADMIN_KEY, getSuperadminKey, setSuperadminKey } from "@/lib/superadminSession";
import type { SuperadminOrgCreated, SuperadminOrgListItem } from "@/types";

type Modal =
  | { kind: "create" }
  | {
      kind: "links";
      org: { slug: string; name: string; phone: string };
      /** Сразу после создания ссылки уже известны — повторный запрос не нужен */
      created?: SuperadminOrgCreated;
    };

const matches = (o: SuperadminOrgListItem, q: string) => {
  const text = q.trim().toLowerCase();
  if (!text) return true;
  const digits = text.replace(/\D/g, "");
  return (
    [o.name, o.slug, o.city].some((v) => v.toLowerCase().includes(text)) ||
    (digits.length > 1 && o.phone.replace(/\D/g, "").includes(digits))
  );
};

function TelegramBadge({ linked }: { linked: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-sm px-2 py-0.5 text-xs font-medium",
        linked ? "bg-success/15 text-success" : "bg-brand/20 text-foreground",
      )}
    >
      {linked ? "Привязано" : "Ожидает привязки"}
    </span>
  );
}

export default function SuperadminPage() {
  const [keyInput, setKeyInput] = useState(getSuperadminKey);
  const [apiKey, setApiKey] = useState(() => getSuperadminKey().trim()); // ключ, с которым загружен список
  const [orgs, setOrgs] = useState<SuperadminOrgListItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [modal, setModal] = useState<Modal | null>(null);
  const [enterBusy, setEnterBusy] = useState<string | null>(null);
  const [enterError, setEnterError] = useState<string | null>(null);
  // Если браузер не дал открыть вкладку, показываем ссылку, чтобы открыть вручную
  const [fallback, setFallback] = useState<{ name: string; url: string; minutes: number } | null>(null);

  // Закрытая страница: поисковикам её индексировать не нужно
  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    const prevTitle = document.title;
    document.title = "Суперадмин — AutoSlot";
    return () => {
      meta.remove();
      document.title = prevTitle;
    };
  }, []);

  const load = useCallback(async (key: string) => {
    setLoading(true);
    setListError(null);
    try {
      setOrgs(await listOrganizations(key));
    } catch (err) {
      setOrgs(null);
      setListError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (apiKey) void load(apiKey);
    else {
      setOrgs(null);
      setListError(null);
    }
  }, [apiKey, load]);

  function connect(ev: FormEvent) {
    ev.preventDefault();
    const key = keyInput.trim();
    setSuperadminKey(key);
    if (key === apiKey && key) void load(key);
    else setApiKey(key);
  }

  function forget() {
    setKeyInput("");
    setSuperadminKey("");
    setApiKey("");
    setFallback(null);
    setEnterError(null);
  }

  async function enterPanel(org: SuperadminOrgListItem) {
    setEnterError(null);
    setFallback(null);
    // Вкладку открываем сразу по клику: после await браузер счёл бы её всплывающей рекламой и заблокировал
    const tab = window.open("", "_blank");
    if (tab) {
      tab.opener = null;
      tab.document.title = org.name;
      tab.document.body.textContent = "Готовим вход…";
    }
    setEnterBusy(org.slug);
    try {
      const link = await createLoginLink(apiKey, org.slug);
      if (tab) tab.location.href = link.login_url;
      else setFallback({ name: org.name, url: link.login_url, minutes: link.expires_in_minutes });
    } catch (err) {
      tab?.close();
      setEnterError(`${org.name}: ${describeError(err)}`);
    } finally {
      setEnterBusy(null);
    }
  }

  function onCreated(org: SuperadminOrgCreated, phone: string) {
    setModal({ kind: "links", org: { slug: org.slug, name: org.name, phone }, created: org });
    void load(apiKey);
  }

  const closeModal = useCallback(() => setModal(null), []);
  const visible = useMemo(() => (orgs ?? []).filter((o) => matches(o, query)), [orgs, query]);
  const waiting = (orgs ?? []).filter((o) => !o.telegram_linked).length;
  const devHint = import.meta.env.DEV && keyInput.trim() !== DEV_SUPERADMIN_KEY;

  return (
    <main className="mx-auto flex min-h-dvh max-w-6xl flex-col gap-5 px-4 py-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold">Суперадмин AutoSlot</h1>
          <p className="text-sm text-muted-foreground">Все подключённые СТО. Страница не для клиентов.</p>
        </div>
        {orgs && (
          <Button size="md" onClick={() => setModal({ kind: "create" })}>
            <Plus className="size-4" aria-hidden />
            Новое СТО
          </Button>
        )}
      </header>

      <section className="space-y-3 rounded-lg border border-border bg-surface p-4 shadow-sm">
        <form onSubmit={connect} className="flex flex-col gap-3 sm:flex-row sm:items-start">
          <div className="flex-1">
            <Field
              label="Ключ суперадмина"
              hint="Значение SUPERADMIN_API_KEY с сервера. Хранится только в этой вкладке и пропадёт при её закрытии."
            >
              {({ id, describedBy }) => (
                <div className="relative">
                  <KeyRound
                    className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    id={id}
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    aria-describedby={describedBy}
                    value={keyInput}
                    onChange={(e) => setKeyInput(e.target.value)}
                    className="pl-10"
                  />
                </div>
              )}
            </Field>
          </div>
          <div className="flex gap-2 sm:mt-7">
            <Button type="submit" size="md" disabled={!keyInput.trim() || loading}>
              {loading ? "Загружаем…" : "Показать СТО"}
            </Button>
            {(keyInput || apiKey) && (
              <Button variant="ghost" size="md" onClick={forget}>
                Забыть ключ
              </Button>
            )}
          </div>
        </form>
        {devHint && (
          <Alert
            tone="info"
            action={
              <Button
                variant="outline"
                size="md"
                onClick={() => {
                  setKeyInput(DEV_SUPERADMIN_KEY);
                  setSuperadminKey(DEV_SUPERADMIN_KEY);
                  setApiKey(DEV_SUPERADMIN_KEY);
                }}
              >
                Подставить dev-ключ
              </Button>
            }
          >
            Локальная разработка: если в <code>.env</code> стоит <code>ALLOW_DEV_SUPERADMIN=true</code> и не задан{" "}
            <code>SUPERADMIN_API_KEY</code>, бэкенд принимает ключ <code className="break-all">{DEV_SUPERADMIN_KEY}</code>.
          </Alert>
        )}
        {listError && <Alert>{listError}</Alert>}
      </section>

      {enterError && <Alert>{enterError}</Alert>}
      {fallback && (
        <Alert tone="info">
          <p className="mb-2">
            Браузер не разрешил открыть вкладку автоматически. Ссылка входа в панель «{fallback.name}» (одноразовая,{" "}
            {fallback.minutes} мин):
          </p>
          <div className="flex flex-wrap gap-2">
            <a
              href={fallback.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-11 items-center rounded-lg bg-brand px-4 text-[15px] font-semibold text-brand-foreground hover:brightness-95"
            >
              Открыть панель
            </a>
            <CopyButton text={fallback.url} label="Копировать ссылку входа" />
          </div>
        </Alert>
      )}

      {orgs && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              Всего СТО: <b className="text-foreground">{orgs.length}</b>
              {waiting > 0 && (
                <>
                  {" "}
                  · ожидают привязки: <b className="text-foreground">{waiting}</b>
                </>
              )}
            </p>
            {orgs.length > 0 && (
              <div className="relative w-full sm:w-72">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  aria-label="Поиск по СТО"
                  placeholder="Название, slug, город, телефон"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="h-11 pl-9"
                />
              </div>
            )}
          </div>

          {orgs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-8 text-center text-muted-foreground">
              Пока нет ни одного СТО. Нажмите «Новое СТО», чтобы создать первое.
            </div>
          ) : visible.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-8 text-center text-muted-foreground">
              Ничего не найдено по запросу «{query}».
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border bg-surface">
              <table className="w-full text-left text-sm">
                <thead className="hidden bg-muted/60 text-xs uppercase tracking-wide text-muted-foreground sm:table-header-group">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Название</th>
                    <th className="px-4 py-2.5 font-medium">Slug</th>
                    <th className="px-4 py-2.5 font-medium">Телефон</th>
                    <th className="px-4 py-2.5 font-medium">Город</th>
                    <th className="px-4 py-2.5 font-medium">Telegram</th>
                    <th className="px-4 py-2.5 font-medium">
                      <span className="sr-only">Действия</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((o) => (
                    <tr
                      key={o.id}
                      className="block space-y-1 border-t border-border px-4 py-3 first:border-t-0 sm:table-row sm:space-y-0 sm:px-0 sm:py-0"
                    >
                      <td className="block text-base font-semibold sm:table-cell sm:px-4 sm:py-3 sm:text-sm">{o.name}</td>
                      <td className="block text-muted-foreground sm:table-cell sm:whitespace-nowrap sm:px-4 sm:py-3">
                        <code>{o.slug}</code>
                      </td>
                      <td className="block sm:table-cell sm:whitespace-nowrap sm:px-4 sm:py-3">
                        {formatPhoneDisplay(o.phone)}
                      </td>
                      <td className="block sm:table-cell sm:px-4 sm:py-3">{o.city}</td>
                      <td className="block sm:table-cell sm:px-4 sm:py-3">
                        <TelegramBadge linked={o.telegram_linked} />
                      </td>
                      <td className="block pt-2 sm:table-cell sm:px-4 sm:py-3 sm:pt-3">
                        <div className="flex flex-wrap gap-2 sm:flex-nowrap sm:justify-end">
                          <Button
                            size="md"
                            className="sm:whitespace-nowrap"
                            disabled={!o.telegram_linked || enterBusy === o.slug}
                            title={o.telegram_linked ? undefined : "Вход станет доступен после привязки Telegram"}
                            aria-label={`Войти в панель: ${o.name}`}
                            onClick={() => enterPanel(o)}
                          >
                            <LogIn className="size-4" aria-hidden />
                            {enterBusy === o.slug ? "Открываем…" : "Войти в панель"}
                          </Button>
                          <Button
                            variant="outline"
                            size="md"
                            className="sm:whitespace-nowrap"
                            aria-label={`Ссылки привязки: ${o.name}`}
                            onClick={() =>
                              setModal({ kind: "links", org: { slug: o.slug, name: o.name, phone: o.phone } })
                            }
                          >
                            Ссылки привязки
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-sm text-muted-foreground">
            «Войти в панель» откроет админку СТО в новой вкладке и заменит текущий вход в админку в этом браузере; для
            чистоты используйте окно инкогнито. Предыдущая неиспользованная ссылка входа этого СТО перестанет работать.
          </p>
        </section>
      )}

      {modal?.kind === "create" && <CreateOrgModal apiKey={apiKey} onClose={closeModal} onCreated={onCreated} />}
      {modal?.kind === "links" && (
        <LinksModal
          apiKey={apiKey}
          slug={modal.org.slug}
          name={modal.org.name}
          phone={modal.org.phone}
          title={modal.created ? `СТО «${modal.created.name}» создано` : undefined}
          preset={
            modal.created && {
              name: modal.created.name,
              slug: modal.created.slug,
              telegram_linked: false,
              booking_url: modal.created.booking_url,
              bind_url: modal.created.bind_url,
              bind_group_url: modal.created.bind_group_url,
            }
          }
          onClose={closeModal}
        />
      )}
    </main>
  );
}
