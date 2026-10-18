import { Link2, LogIn, LogOut, Pencil, Plus, RotateCw, Search, Trash2, UserPlus } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError } from "@/api/client";
import { createLoginLink, listCompanies, listOrganizations, logout, SUPERADMIN_UNAUTHORIZED } from "@/api/superadmin";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ColorSchemeSwitcher } from "@/components/ui/ColorSchemeSwitcher";
import { Input } from "@/components/ui/Field";
import { Skeleton } from "@/components/ui/Skeleton";
import { Spinner } from "@/components/ui/Spinner";
import { useToast } from "@/components/ui/Toast";
import { ActionMenu } from "@/components/superadmin/ActionMenu";
import { CompaniesSection } from "@/components/superadmin/CompaniesSection";
import { CreateOrgModal } from "@/components/superadmin/CreateOrgModal";
import { DeleteOrgModal } from "@/components/superadmin/DeleteOrgModal";
import { EditOrgModal } from "@/components/superadmin/EditOrgModal";
import { LinksModal } from "@/components/superadmin/LinksModal";
import { OwnerInviteModal } from "@/components/superadmin/OwnerInviteModal";
import { UsersSection } from "@/components/superadmin/UsersSection";
import { CopyButton, describeError, useClosedPage } from "@/components/superadmin/shared";
import { cn } from "@/lib/cn";
import { formatPhoneDisplay } from "@/lib/format";
import type { SuperadminCompany, SuperadminOrgCreated, SuperadminOrgListItem, SuperadminOrgUpdated } from "@/types";

type Modal =
  | { kind: "create"; companyId?: string }
  | { kind: "edit"; org: SuperadminOrgListItem }
  | { kind: "invite"; org: SuperadminOrgListItem }
  | { kind: "delete"; org: SuperadminOrgListItem }
  | {
      kind: "links";
      org: { id: string; slug: string; name: string; phone: string };
      /** Сразу после создания ссылки уже известны — повторный запрос не нужен */
      created?: SuperadminOrgCreated;
      /** После смены slug окно показывает обновлённый адрес страницы записи */
      slugChanged?: boolean;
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

function InactiveBadge() {
  return (
    <span className="ml-2 inline-flex shrink-0 items-center rounded-sm bg-danger/15 px-2 py-0.5 align-middle text-xs font-medium text-danger">
      Отключено
    </span>
  );
}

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

const LOGIN = "/superadmin/login";

/** Нет входа: сессии нет (401) либо суперадминка выключена на сервере (404) — и то и другое объяснит страница входа. */
const needsLogin = (err: unknown) =>
  err instanceof ApiError && (err.status === 401 || (err.status === 404 && err.message === "Not Found"));

export default function SuperadminPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [orgs, setOrgs] = useState<SuperadminOrgListItem[] | null>(null);
  const [companies, setCompanies] = useState<SuperadminCompany[]>([]);
  const [tab, setTab] = useState<"orgs" | "companies" | "users">("orgs");
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [modal, setModal] = useState<Modal | null>(null);
  const [enterBusy, setEnterBusy] = useState<string | null>(null);
  const [enterError, setEnterError] = useState<string | null>(null);
  // Если браузер не дал открыть вкладку, показываем ссылку, чтобы открыть вручную
  const [fallback, setFallback] = useState<{ name: string; url: string; minutes: number } | null>(null);

  useClosedPage("Суперадмин — AutoSlot");

  // Сессия — в httpOnly-cookie, из JS её не видно: вошли мы или нет, говорит сам запрос списка
  const load = useCallback(async () => {
    setLoading(true);
    setListError(null);
    try {
      setOrgs(await listOrganizations());
      // Сети нужны для выбора в окнах СТО и для вкладки «Сети»; без них панель СТО работает как раньше
      try {
        setCompanies(await listCompanies());
      } catch {
        setCompanies([]);
      }
    } catch (err) {
      setOrgs(null);
      if (needsLogin(err)) navigate(LOGIN, { replace: true });
      else setListError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  useEffect(() => {
    void load();
  }, [load]);

  // Сессия кончилась посреди работы (любой запрос панели или её окон ответил 401) — на страницу входа
  useEffect(() => {
    const toLogin = () => navigate(LOGIN, { replace: true });
    window.addEventListener(SUPERADMIN_UNAUTHORIZED, toLogin);
    return () => window.removeEventListener(SUPERADMIN_UNAUTHORIZED, toLogin);
  }, [navigate]);

  async function signOut() {
    try {
      await logout();
    } catch {
      /* cookie могла не стереться (нет сети): страница входа это заметит и вернёт обратно в панель */
    }
    navigate(LOGIN, { replace: true });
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
      const link = await createLoginLink(org.slug);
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
    toast.success(`СТО «${org.name}» создано`);
    setModal({ kind: "links", org: { id: org.id, slug: org.slug, name: org.name, phone }, created: org });
    void load();
  }

  function onSaved(org: SuperadminOrgUpdated, slugChanged: boolean) {
    toast.success(`СТО «${org.name}» сохранено`);
    // Строку обновляем сразу, не дожидаясь перезагрузки списка
    setOrgs((rows) => rows && rows.map((o) => (o.id === org.id ? { ...o, ...org } : o)));
    setModal(
      slugChanged
        ? { kind: "links", org: { id: org.id, slug: org.slug, name: org.name, phone: org.phone }, slugChanged: true }
        : null,
    );
    void load();
  }

  function onDeleted(org: SuperadminOrgListItem) {
    toast.success(`СТО «${org.name}» удалено`);
    // Строка пропадает сразу, не дожидаясь перезагрузки списка
    setOrgs((rows) => rows && rows.filter((o) => o.id !== org.id));
    setModal(null);
    void load();
  }

  const closeModal = useCallback(() => setModal(null), []);
  const visible = useMemo(() => (orgs ?? []).filter((o) => matches(o, query)), [orgs, query]);
  const waiting = (orgs ?? []).filter((o) => !o.telegram_linked).length;

  return (
    <main className="mx-auto flex min-h-dvh max-w-6xl flex-col gap-5 px-4 py-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold">Суперадмин AutoSlot</h1>
          <p className="text-sm text-muted-foreground">Все подключённые СТО. Страница не для клиентов.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ColorSchemeSwitcher className="size-11 border border-border bg-surface" />
          {orgs && tab === "orgs" && (
            <Button size="md" onClick={() => setModal({ kind: "create" })}>
              <Plus className="size-4" aria-hidden />
              Новое СТО
            </Button>
          )}
          <Button variant="ghost" size="md" onClick={() => void signOut()}>
            <LogOut className="size-4" aria-hidden />
            Выйти
          </Button>
        </div>
      </header>

      {orgs && (
        <div className="flex items-end justify-between gap-3 border-b border-border">
        <div role="tablist" aria-label="Раздел" className="flex gap-1">
          {(
            [
              ["orgs", "СТО"],
              ["companies", "Сети"],
              ["users", "Пользователи и доступы"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                "-mb-px h-11 border-b-2 px-4 text-sm font-medium transition-colors",
                tab === id ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
              {id === "companies" && companies.length > 0 && ` (${companies.length})`}
            </button>
          ))}
        </div>
        <span role="status" className="mb-3 flex min-h-4 items-center gap-1.5 text-xs text-muted-foreground">
          {loading && (
            <>
              <Spinner className="size-3.5" />
              Обновляем…
            </>
          )}
        </span>
        </div>
      )}

      {loading && !orgs && (
        <div aria-busy="true" aria-label="Загружаем СТО" className="space-y-3">
          <Skeleton className="h-11 w-72" />
          <Skeleton className="h-40" />
        </div>
      )}

      {listError && (
        <Alert
          action={
            <Button size="md" variant="outline" onClick={() => void load()}>
              <RotateCw className="size-4" aria-hidden />
              Повторить
            </Button>
          }
        >
          {listError}
        </Alert>
      )}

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
            <CopyButton text={fallback.url} label="Копировать ссылку входа" copiedMessage="Ссылка скопирована" />
          </div>
        </Alert>
      )}

      {orgs && tab === "companies" && (
        <CompaniesSection
          companies={companies}
          orgs={orgs}
          onChanged={() => void load()}
          onCreateBranch={(companyId) => {
            setTab("orgs");
            setModal({ kind: "create", companyId });
          }}
        />
      )}

      {orgs && tab === "users" && <UsersSection orgs={orgs} />}

      {orgs && tab === "orgs" && (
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
            <div className="rounded-lg border border-border bg-surface">
              {/* Широкая таблица прокручивается внутри обёртки, а не обрезается и не двигает всю страницу */}
              <div className="thin-scroll overflow-x-auto overscroll-x-contain rounded-lg">
                <table className="w-full text-left text-sm">
                  <thead className="hidden bg-muted/60 text-xs uppercase tracking-wide text-muted-foreground md:table-header-group">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Название</th>
                      <th className="px-4 py-2.5 font-medium">Slug</th>
                      <th className="px-4 py-2.5 font-medium">Телефон</th>
                      <th className="px-4 py-2.5 font-medium">Город</th>
                      <th className="px-4 py-2.5 font-medium">Telegram</th>
                      <th className="sticky right-0 bg-muted px-4 py-2.5 font-medium">
                        <span className="sr-only">Действия</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((o) => (
                      <tr
                        key={o.id}
                        className="block space-y-1 border-t border-border px-4 py-3 first:border-t-0 md:table-row md:space-y-0 md:px-0 md:py-0"
                      >
                        <td className="block text-base font-semibold md:table-cell md:px-4 md:py-3 md:text-sm">
                          {o.name}
                          {!o.is_active && <InactiveBadge />}
                          {o.company_name && (
                            <span className="block text-xs font-normal text-muted-foreground">Сеть: {o.company_name}</span>
                          )}
                        </td>
                        <td className="block text-muted-foreground md:table-cell md:whitespace-nowrap md:px-4 md:py-3">
                          <code>{o.slug}</code>
                        </td>
                        <td className="block md:table-cell md:whitespace-nowrap md:px-4 md:py-3">
                          {formatPhoneDisplay(o.phone)}
                        </td>
                        <td className="block md:table-cell md:px-4 md:py-3">{o.city}</td>
                        <td className="block md:table-cell md:px-4 md:py-3">
                          <TelegramBadge linked={o.telegram_linked} />
                        </td>
                        {/* Колонка действий липкая: при горизонтальной прокрутке кнопки остаются на виду */}
                        <td className="block pt-2 md:sticky md:right-0 md:table-cell md:bg-surface md:px-4 md:py-3 md:pt-3 md:shadow-[-10px_0_10px_-10px_hsl(var(--foreground)/0.25)]">
                          <div className="flex gap-2 md:justify-end">
                            <Button
                              size="md"
                              className="flex-1 whitespace-nowrap px-3 md:flex-none md:px-4"
                              loading={enterBusy === o.slug}
                              disabled={!o.telegram_linked || !o.is_active}
                              title={
                                !o.is_active
                                  ? "СТО отключено: вход в админку закрыт"
                                  : o.telegram_linked
                                    ? undefined
                                    : "Вход станет доступен после привязки Telegram"
                              }
                              aria-label={`Войти в панель: ${o.name}`}
                              onClick={() => enterPanel(o)}
                            >
                              <LogIn className="size-4" aria-hidden />
                              {enterBusy === o.slug ? "Открываем…" : "Войти в панель"}
                            </Button>
                            <Button
                              variant="outline"
                              size="md"
                              className="w-11 px-0 sm:w-auto sm:flex-1 sm:px-3 md:flex-none md:whitespace-nowrap md:px-4"
                              aria-label={`Редактировать: ${o.name}`}
                              title="Редактировать"
                              onClick={() => setModal({ kind: "edit", org: o })}
                            >
                              <Pencil className="size-4" aria-hidden />
                              {/* На телефоне — только иконка: три кнопки с подписями в карточку не помещаются */}
                              <span className="hidden sm:inline">Редактировать</span>
                            </Button>
                            <ActionMenu
                              label={`Действия: ${o.name}`}
                              items={[
                                {
                                  label: "Ссылки привязки",
                                  ariaLabel: `Ссылки привязки: ${o.name}`,
                                  icon: <Link2 />,
                                  onSelect: () =>
                                    setModal({ kind: "links", org: { id: o.id, slug: o.slug, name: o.name, phone: o.phone } }),
                                },
                                {
                                  label: "Пригласить владельца",
                                  ariaLabel: `Пригласить владельца СТО: ${o.name}`,
                                  icon: <UserPlus />,
                                  onSelect: () => setModal({ kind: "invite", org: o }),
                                },
                                {
                                  label: "Удалить СТО…",
                                  ariaLabel: `Удалить СТО: ${o.name}`,
                                  icon: <Trash2 />,
                                  danger: true,
                                  onSelect: () => setModal({ kind: "delete", org: o }),
                                },
                              ]}
                            />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          <p className="text-sm text-muted-foreground">
            «Войти в панель» откроет админку СТО в новой вкладке в режиме поддержки: сессия живёт только в этой вкладке
            (несколько часов), обычный вход в админку в этом браузере не затрагивается. Предыдущая неиспользованная
            ссылка поддержки этого СТО перестанет работать.
          </p>
        </section>
      )}

      {modal?.kind === "create" && (
        <CreateOrgModal onClose={closeModal} onCreated={onCreated} companies={companies} defaultCompanyId={modal.companyId} />
      )}
      {modal?.kind === "edit" && (
        <EditOrgModal
          org={modal.org}
          companies={companies}
          onClose={closeModal}
          onSaved={onSaved}
          onRequestDelete={() => setModal({ kind: "delete", org: modal.org })}
        />
      )}
      {modal?.kind === "delete" && (
        <DeleteOrgModal org={modal.org} onClose={closeModal} onDeleted={() => onDeleted(modal.org)} />
      )}
      {modal?.kind === "invite" && (
        <OwnerInviteModal
          target={{
            organizationId: modal.org.id,
            organizationName: modal.org.name,
            companyId: modal.org.company_id ?? undefined,
          }}
          onClose={closeModal}
        />
      )}
      {modal?.kind === "links" && (
        <LinksModal
          orgId={modal.org.id}
          slug={modal.org.slug}
          name={modal.org.name}
          phone={modal.org.phone}
          title={
            modal.created
              ? `СТО «${modal.created.name}» создано`
              : modal.slugChanged
                ? `Адрес обновлён: ${modal.org.name}`
                : undefined
          }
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
