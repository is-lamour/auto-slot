import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { filenameFromDisposition } from "@/api/client";
import i18n from "@/i18n";
import { setBranch, setToken } from "@/lib/adminSession";
import { todayInTz } from "@/lib/dates";
import { daysInRange, presetRange, rangeError } from "@/lib/exportPeriod";
import AdminLayout from "@/pages/admin/AdminLayout";
import HistoryPage from "@/pages/admin/HistoryPage";

vi.mock("@/lib/download", () => ({ saveBlob: vi.fn() }));
import { saveBlob } from "@/lib/download";

const TZ = "Asia/Almaty";
const TODAY = todayInTz(TZ);
const FILE = "autoslot-nomad-auto-2026-10-01_2026-10-20.xlsx";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Бэкенд кабинета: /me, история (пустая) и выгрузка — файл или ошибка exportReply. */
function mockAdmin(exportReply?: () => Response) {
  const exports: { url: URL; headers: Headers }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.endsWith("/admin/auth/me")) return json(200, { id: "o1", name: "Nomad Auto", slug: "nomad-auto", timezone: TZ });
      if (url.pathname.endsWith("/admin/bookings/export")) {
        exports.push({ url, headers: new Headers(init?.headers) });
        return exportReply
          ? exportReply()
          : new Response(new Blob(["PK-xlsx"]), {
              status: 200,
              headers: { "content-disposition": `attachment; filename="${FILE}"; filename*=UTF-8''${FILE}` },
            });
      }
      if (url.pathname.endsWith("/admin/bookings")) return json(200, []);
      return json(404, { detail: "no mock" });
    }),
  );
  return exports;
}

const renderHistory = () =>
  render(
    <MemoryRouter initialEntries={["/admin/history"]}>
      <Routes>
        <Route path="/admin" element={<AdminLayout />}>
          <Route path="history" element={<HistoryPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

async function openModal(user: ReturnType<typeof userEvent.setup>) {
  renderHistory();
  await user.click(await screen.findByRole("button", { name: "Скачать Excel" }));
  return screen.getByRole("dialog", { name: "Выгрузка записей в Excel" });
}

// ───────────────────────────── период и имя файла ─────────────────────────────

describe("период выгрузки", () => {
  it("пресеты: этот месяц с 1-го числа, прошлый месяц целиком (и через Новый год), 30 дней", () => {
    expect(presetRange("thisMonth", "2026-10-20")).toEqual({ from: "2026-10-01", to: "2026-10-20" });
    expect(presetRange("lastMonth", "2026-10-20")).toEqual({ from: "2026-09-01", to: "2026-09-30" });
    expect(presetRange("lastMonth", "2026-01-05")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(presetRange("lastMonth", "2028-03-01")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(presetRange("last30", "2026-10-20")).toEqual({ from: "2026-09-21", to: "2026-10-20" });
  });

  it("те же ограничения, что на сервере: обе даты, порядок, не длиннее 93 дней включительно", () => {
    expect(rangeError("", "2026-10-20")).toBe("dates");
    expect(rangeError("2026-10-21", "2026-10-20")).toBe("order");
    expect(daysInRange("2030-01-01", "2030-04-03")).toBe(93);
    expect(rangeError("2030-01-01", "2030-04-03")).toBeNull();
    expect(rangeError("2030-01-01", "2030-04-04")).toBe("tooLong");
    expect(rangeError("2026-10-20", "2026-10-20")).toBeNull();
  });

  it("имя файла: filename* важнее запасного filename, без заголовка — null", () => {
    expect(filenameFromDisposition(`attachment; filename="a_b.xlsx"; filename*=UTF-8''%D0%B0%20b.xlsx`)).toBe("а b.xlsx");
    expect(filenameFromDisposition('attachment; filename="report.xlsx"')).toBe("report.xlsx");
    expect(filenameFromDisposition("attachment; filename=report.xlsx")).toBe("report.xlsx");
    expect(filenameFromDisposition(null)).toBeNull();
  });
});

// ───────────────────────────── окно выгрузки на странице истории ─────────────────────────────

describe("выгрузка в Excel из истории", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(saveBlob).mockClear();
    setToken("test-token");
    setBranch(null);
  });

  it("по умолчанию — этот месяц и все статусы; файл сохраняется с именем от сервера", async () => {
    const user = userEvent.setup();
    setBranch("branch-2");
    const exports = mockAdmin();
    const dialog = await openModal(user);

    expect(within(dialog).getByRole("button", { name: "Этот месяц" })).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByLabelText("Начало периода")).toHaveValue(`${TODAY.slice(0, 7)}-01`);
    expect(within(dialog).getByLabelText("Конец периода")).toHaveValue(TODAY);
    for (const name of ["Все статусы", "Ждёт подтверждения", "Подтверждена", "Завершена", "Отменена", "Отклонена"]) {
      expect(within(dialog).getByRole("checkbox", { name })).toBeChecked();
    }

    await user.click(screen.getByRole("button", { name: "Скачать" }));
    expect(exports).toHaveLength(1);
    const { url, headers } = exports[0];
    expect(url.searchParams.get("from_date")).toBe(`${TODAY.slice(0, 7)}-01`);
    expect(url.searchParams.get("to_date")).toBe(TODAY);
    expect(url.searchParams.get("lang")).toBe("ru");
    expect(url.searchParams.getAll("status")).toEqual([]); // все статусы — без фильтра
    expect(headers.get("Authorization")).toBe("Bearer test-token");
    expect(headers.get("X-Organization-Id")).toBe("branch-2"); // активный филиал
    expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), FILE);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("часть статусов уходит в запрос в порядке списка; без статусов скачать нельзя", async () => {
    const user = userEvent.setup();
    const exports = mockAdmin();
    const dialog = await openModal(user);

    await user.click(within(dialog).getByRole("checkbox", { name: "Ждёт подтверждения" }));
    await user.click(within(dialog).getByRole("checkbox", { name: "Подтверждена" }));
    expect(within(dialog).getByRole("checkbox", { name: "Все статусы" })).not.toBeChecked();
    await user.click(within(dialog).getByRole("checkbox", { name: "Подтверждена" }));
    await user.click(screen.getByRole("button", { name: "Скачать" }));
    expect(exports[0].url.searchParams.getAll("status")).toEqual(["confirmed", "completed", "cancelled", "rejected"]);
  });

  it("снятый флажок «Все статусы» снимает все: подсказка и неактивная кнопка", async () => {
    const user = userEvent.setup();
    const exports = mockAdmin();
    const dialog = await openModal(user);

    await user.click(within(dialog).getByRole("checkbox", { name: "Все статусы" }));
    expect(within(dialog).getByRole("checkbox", { name: "Завершена" })).not.toBeChecked();
    expect(within(dialog).getByText("Выберите хотя бы один статус")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Скачать" })).toBeDisabled();
    await user.click(within(dialog).getByRole("checkbox", { name: "Все статусы" }));
    expect(screen.getByRole("button", { name: "Скачать" })).toBeEnabled();
    expect(exports).toHaveLength(0);
  });

  it("пресет «Прошлый месяц» и свои даты; период длиннее 93 дней не отправляется", async () => {
    const user = userEvent.setup();
    const exports = mockAdmin();
    const dialog = await openModal(user);

    await user.click(within(dialog).getByRole("button", { name: "Прошлый месяц" }));
    const last = presetRange("lastMonth", TODAY);
    expect(within(dialog).getByLabelText("Начало периода")).toHaveValue(last.from);
    expect(within(dialog).getByLabelText("Конец периода")).toHaveValue(last.to);

    const from = within(dialog).getByLabelText("Начало периода");
    await user.clear(from);
    await user.type(from, "2026-01-01");
    const to = within(dialog).getByLabelText("Конец периода");
    await user.clear(to);
    await user.type(to, "2026-06-30");
    expect(within(dialog).getByRole("button", { name: "Свой период" })).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByText("Период не может быть длиннее 93 дней")).toBeInTheDocument();
    expect(to).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Скачать" })).toBeDisabled();
    expect(exports).toHaveLength(0);
  });

  it("ошибка сервера export_too_large — понятный текст, окно остаётся открытым", async () => {
    const user = userEvent.setup();
    mockAdmin(() => json(422, { detail: "В выгрузке больше 10000 записей…", code: "export_too_large" }));
    await openModal(user);
    await user.click(screen.getByRole("button", { name: "Скачать" }));
    expect(await screen.findByText("В выгрузке слишком много записей. Выберите период короче или меньше статусов")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(saveBlob).not.toHaveBeenCalled();
  });

  it("на казахском интерфейсе — казахские подписи и lang=kk в запросе", async () => {
    const user = userEvent.setup();
    await i18n.changeLanguage("kk");
    const exports = mockAdmin();
    renderHistory();
    await user.click(await screen.findByRole("button", { name: "Excel жүктеп алу" }));
    const dialog = screen.getByRole("dialog", { name: "Жазылуларды Excel-ге жүктеп алу" });
    expect(within(dialog).getByRole("checkbox", { name: "Барлық мәртебе" })).toBeChecked();
    expect(within(dialog).getByRole("button", { name: "Осы ай" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Жүктеп алу" }));
    expect(exports[0].url.searchParams.get("lang")).toBe("kk");
  });
});
