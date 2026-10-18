import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/client";
import { localizeApiError } from "@/lib/apiErrors";

/* Ошибки сервера переводятся по машинному коду; русский detail — только запасной вариант. */

const err = (status: number, code: string, detail: string) => new ApiError(status, code, detail);

describe("localizeApiError: коды сервера", () => {
  it("slot_unavailable: русский и казахский тексты из словаря, а не detail сервера", () => {
    const e = err(409, "slot_unavailable", "Это время только что заняли. Выберите другое");
    expect(localizeApiError(e, "ru")).toBe("Это время только что заняли. Выберите другое");
    expect(localizeApiError(e, "kk")).toBe("Бұл уақытты жаңа ғана алып қойды. Басқасын таңдаңыз");
  });

  it.each(["slot_unavailable", "duplicate_booking", "too_many_bookings", "rate_limited", "not_found"])(
    "%s: на kk показывается казахский текст",
    (code) => {
      const kk = localizeApiError(err(409, code, "Русский detail сервера"), "kk");
      expect(kk).not.toBe("Русский detail сервера");
      expect(kk).not.toBe(localizeApiError(err(409, code, "Русский detail сервера"), "ru"));
    },
  );

  it("duplicate_booking и too_many_bookings переводятся независимо от формулировки detail", () => {
    expect(localizeApiError(err(409, "duplicate_booking", "любой текст"), "kk")).toContain("белсенді жазылу");
    expect(localizeApiError(err(409, "too_many_bookings", "любой текст"), "kk")).toContain("ең көп саны");
  });

  it.each(["org_daily_limit", "online_booking_unavailable"])("%s: телефон СТО из detail сохраняется", (code) => {
    const detail = "Онлайн-запись временно недоступна. Позвоните в СТО: +7 701 234 56 78";
    expect(localizeApiError(err(409, code, detail), "ru")).toMatch(/: \+7 701 234 56 78$/);
    expect(localizeApiError(err(409, code, detail), "kk")).toMatch(/: \+7 701 234 56 78$/);
  });

  it("org_daily_limit без телефона в detail: текст без хвоста", () => {
    expect(localizeApiError(err(409, "org_daily_limit", "Лимит"), "ru")).toBe(
      "Онлайн-запись временно недоступна. Позвоните в СТО",
    );
  });
});

describe("localizeApiError: клиентские и неизвестные коды", () => {
  it("network и validation переводятся на оба языка", () => {
    expect(localizeApiError(new ApiError(0, "network", "Нет связи с сервером. Проверьте интернет и повторите"), "kk")).toBe(
      "Сервермен байланыс жоқ. Интернетті тексеріп, қайталаңыз",
    );
    expect(localizeApiError(new ApiError(422, "validation", "Проверьте заполненные поля"), "ru")).toBe(
      "Проверьте заполненные поля",
    );
  });

  it("общее сообщение без detail переводится", () => {
    expect(localizeApiError(err(500, "http_500", "Что-то пошло не так. Повторите попытку"), "kk")).toBe(
      "Бірдеңе дұрыс болмады. Қайталап көріңіз",
    );
  });

  it("неизвестный код: русский detail как fallback на обоих языках", () => {
    const e = err(409, "some_new_code", "Новая серверная ошибка");
    expect(localizeApiError(e, "ru")).toBe("Новая серверная ошибка");
    expect(localizeApiError(e, "kk")).toBe("Новая серверная ошибка");
  });
});
