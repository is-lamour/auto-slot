import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "@/App";
import { RouteLoadingSpinner } from "@/components/ui/RouteLoadingSpinner";
import i18n, { loadNamespace, resources } from "@/i18n";

/* Разделение кода (P2-10): основной чанк несёт только common/client, admin и landing приходят с ленивыми страницами. */

describe("словари: синхронные и ленивые", () => {
  it("в основном бандле только common и client", () => {
    expect(Object.keys(resources.ru).sort()).toEqual(["client", "common"]);
    expect(Object.keys(resources.kk).sort()).toEqual(["client", "common"]);
  });

  it("loadNamespace кладёт словарь сразу для ru и kk", async () => {
    await loadNamespace("admin");
    expect(i18n.hasResourceBundle("ru", "admin")).toBe(true);
    expect(i18n.hasResourceBundle("kk", "admin")).toBe(true);
    expect(i18n.t("errors.generic", { ns: "admin", lng: "kk" })).toBe("Бірдеңе дұрыс болмады. Қайталап көріңіз");
  });

  it("повторный вызов не грузит словарь заново", () => {
    expect(loadNamespace("landing")).toBe(loadNamespace("landing"));
  });

  it("подпись кнопки закрытия уведомления теперь в common: форма записи не тянет admin", () => {
    expect(i18n.t("toastClose", { ns: "common", lng: "ru" })).toBe("Закрыть уведомление");
    expect(i18n.t("toastClose", { ns: "common", lng: "kk" })).toBe("Хабарландыруды жабу");
  });
});

describe("ленивые маршруты", () => {
  it("заглушка загрузки доступна скринридеру и подписана на языке интерфейса", () => {
    render(<RouteLoadingSpinner />);
    expect(screen.getByRole("status", { name: "Загрузка" })).toHaveAttribute("aria-busy", "true");
  });

  it("кабинет открывается через ленивый чанк: /admin/login рисует форму входа", async () => {
    window.history.pushState({}, "", "/admin/login");
    render(<App />);
    expect(await screen.findByRole("button", { name: "Войти" })).toBeInTheDocument();
    window.history.pushState({}, "", "/");
  });

  it("неизвестный адрес внутри /admin даёт 404, как и раньше", async () => {
    window.history.pushState({}, "", "/admin/нет-такого-раздела");
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Страница не найдена" })).toBeInTheDocument();
    window.history.pushState({}, "", "/");
  });
});
