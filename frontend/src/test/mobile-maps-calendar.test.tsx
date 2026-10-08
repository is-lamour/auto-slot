import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddressLink } from "@/components/booking/AddressLink";
import { CalendarMenu } from "@/components/booking/CalendarMenu";
import { addToCalendar } from "@/lib/ics";
import { getPreferredMap, mobileMapLinks, openMap, setPreferredMap } from "@/lib/maps";
import { detectPlatform, navigation } from "@/lib/platform";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36";

const setUa = (ua: string) => vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
const Q = encodeURIComponent("ул. Абая, 1, Алматы");

let assign: ReturnType<typeof vi.spyOn>;
let open: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  assign = vi.spyOn(navigation, "assign").mockImplementation(() => {});
  open = vi.spyOn(navigation, "open").mockImplementation(() => null);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("определение платформы", () => {
  it("iPhone, Android, iPad под видом Mac и обычный компьютер", () => {
    expect(detectPlatform({ userAgent: IPHONE, platform: "iPhone", maxTouchPoints: 5 })).toBe("ios");
    expect(detectPlatform({ userAgent: ANDROID, platform: "Linux armv8l", maxTouchPoints: 5 })).toBe("android");
    expect(detectPlatform({ userAgent: "Mozilla/5.0 (Macintosh)", platform: "MacIntel", maxTouchPoints: 5 })).toBe("ios");
    expect(detectPlatform({ userAgent: "Mozilla/5.0 (Macintosh)", platform: "MacIntel", maxTouchPoints: 0 })).toBe("desktop");
    expect(detectPlatform({ userAgent: "Mozilla/5.0 (Windows NT 10.0)", platform: "Win32", maxTouchPoints: 0 })).toBe("desktop");
  });
});

describe("ссылки на карты для телефона", () => {
  it("iOS: 2ГИС, Яндекс Карты, Apple Maps — со схемами приложений", () => {
    const links = mobileMapLinks("ios", "ул. Абая, 1", "Алматы");
    expect(links.map((l) => l.label)).toEqual(["2ГИС", "Яндекс Карты", "Apple Maps"]);
    expect(links.map((l) => l.appHref)).toEqual([
      `dgis://2gis.ru/search/${Q}`,
      `yandexmaps://maps.yandex.ru/?text=${Q}`,
      `maps://?daddr=${Q}`,
    ]);
  });

  it("Android: 2ГИС, Яндекс Карты, Google Maps (https-маршрут, без схемы)", () => {
    const links = mobileMapLinks("android", "ул. Абая, 1", "Алматы");
    expect(links.map((l) => l.label)).toEqual(["2ГИС", "Яндекс Карты", "Google Maps"]);
    expect(links[2].appHref).toBeUndefined();
    expect(links[2].href).toBe(`https://www.google.com/maps/dir/?api=1&destination=${Q}`);
    expect(links[0].href).toBe(`https://2gis.kz/search/${Q}`); // откат на веб
  });
});

describe("openMap: схема приложения и откат на веб за 1,5 с", () => {
  const link = () => mobileMapLinks("android", "ул. Абая, 1", "Алматы")[0];

  it("приложение открылось (страница потеряла фокус) — веб-версию не открываем", () => {
    vi.useFakeTimers();
    openMap(link());
    expect(assign).toHaveBeenCalledWith(link().appHref);
    window.dispatchEvent(new Event("blur"));
    vi.advanceTimersByTime(1600);
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("страница ушла в фон (visibilitychange) — тоже не откатываемся", () => {
    vi.useFakeTimers();
    openMap(link());
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(1600);
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("приложения нет — через 1,5 с открывается веб-версия", () => {
    vi.useFakeTimers();
    openMap(link());
    vi.advanceTimersByTime(1400);
    expect(assign).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(200);
    expect(assign).toHaveBeenLastCalledWith(link().href);
  });

  it("слушатели снимаются: поздний blur ничего не ломает", () => {
    vi.useFakeTimers();
    const remove = vi.spyOn(window, "removeEventListener");
    openMap(link());
    vi.advanceTimersByTime(1600);
    expect(remove).toHaveBeenCalledWith("blur", expect.any(Function));
  });

  it("ссылка без схемы (Google Maps) открывается в новой вкладке сразу", () => {
    openMap(mobileMapLinks("android", "ул. Абая, 1", "Алматы")[2]);
    expect(open).toHaveBeenCalledWith(expect.stringContaining("google.com/maps/dir"));
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("запомненное приложение карт", () => {
  it("сохраняется, читается и сбрасывается; мусор игнорируется", () => {
    expect(getPreferredMap()).toBeNull();
    setPreferredMap("2gis");
    expect(getPreferredMap()).toBe("2gis");
    localStorage.setItem("autoslot:map-app", "evil");
    expect(getPreferredMap()).toBeNull();
    setPreferredMap("yandex");
    setPreferredMap(null);
    expect(getPreferredMap()).toBeNull();
  });

  it("недоступный localStorage не роняет страницу", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(getPreferredMap()).toBeNull();
    expect(() => setPreferredMap("2gis")).not.toThrow();
  });
});

describe("адрес на телефоне: шторка выбора карт", () => {
  const renderLink = () => render(<AddressLink address="ул. Абая, 1" city="Алматы" />);
  const addressButton = () => screen.getByRole("button", { name: /ул\. Абая, 1/ });

  it("iOS: в шторке 2ГИС, Яндекс Карты, Apple Maps; выбор открывает схему и закрывает шторку", async () => {
    setUa(IPHONE);
    const user = userEvent.setup();
    renderLink();
    await user.click(addressButton());

    const dialog = screen.getByRole("dialog", { name: "Открыть адрес в картах" });
    expect(within(dialog).getAllByRole("button").filter((b) => b.textContent !== "").map((b) => b.textContent)).toEqual(
      expect.arrayContaining(["2ГИС", "Яндекс Карты", "Apple Maps"]),
    );
    expect(within(dialog).queryByText("Google Maps")).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Apple Maps" }));
    expect(assign).toHaveBeenCalledWith(`maps://?daddr=${Q}`);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(getPreferredMap()).toBeNull(); // галочку не ставили — не запоминаем
  });

  it("Android: вместо Apple Maps — Google Maps", async () => {
    setUa(ANDROID);
    const user = userEvent.setup();
    renderLink();
    await user.click(addressButton());
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Google Maps" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Apple Maps" })).not.toBeInTheDocument();
  });

  it("«Запомнить мой выбор»: в следующий раз карты открываются сразу, без шторки", async () => {
    setUa(ANDROID);
    const user = userEvent.setup();
    renderLink();
    await user.click(addressButton());
    await user.click(screen.getByRole("checkbox", { name: /Запомнить мой выбор/ }));
    await user.click(screen.getByRole("button", { name: "2ГИС" }));
    expect(getPreferredMap()).toBe("2gis");
    expect(assign).toHaveBeenCalledWith(`dgis://2gis.ru/search/${Q}`);

    assign.mockClear();
    await user.click(addressButton());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(assign).toHaveBeenCalledWith(`dgis://2gis.ru/search/${Q}`);
  });

  it("запомненное приложение подхватывается после перезагрузки, выбор можно сменить", async () => {
    setUa(ANDROID);
    setPreferredMap("2gis");
    const user = userEvent.setup();
    renderLink();

    await user.click(screen.getByRole("button", { name: "Откроется в 2ГИС · сменить" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("checkbox", { name: /Запомнить мой выбор/ })).toBeChecked();

    await user.click(within(dialog).getByRole("button", { name: "Яндекс Карты" }));
    expect(getPreferredMap()).toBe("yandex");
    expect(screen.getByRole("button", { name: "Откроется в Яндекс Карты · сменить" })).toBeInTheDocument();
  });

  it("при смене можно снять галочку — запомненный выбор сбрасывается и снова спрашиваем", async () => {
    setUa(ANDROID);
    setPreferredMap("2gis");
    const user = userEvent.setup();
    renderLink();
    await user.click(screen.getByRole("button", { name: /сменить/ }));
    await user.click(screen.getByRole("checkbox", { name: /Запомнить мой выбор/ }));
    await user.click(screen.getByRole("button", { name: "Яндекс Карты" }));
    expect(getPreferredMap()).toBeNull();
    expect(screen.queryByRole("button", { name: /сменить/ })).not.toBeInTheDocument();
  });

  it("выбор, не подходящий платформе (Apple Maps на Android), игнорируется — снова шторка", async () => {
    setUa(ANDROID);
    setPreferredMap("apple");
    const user = userEvent.setup();
    renderLink();
    expect(screen.queryByRole("button", { name: /сменить/ })).not.toBeInTheDocument();
    await user.click(addressButton());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("шторка закрывается по Escape", async () => {
    setUa(IPHONE);
    const user = userEvent.setup();
    renderLink();
    await user.click(addressButton());
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("на компьютере выбор не запоминается и схемы не используются — прежнее меню с https", async () => {
    setPreferredMap("2gis");
    const user = userEvent.setup();
    renderLink();
    expect(screen.queryByRole("button", { name: /сменить/ })).not.toBeInTheDocument();
    await user.click(addressButton());
    expect(screen.getByRole("menuitem", { name: "2ГИС" })).toHaveAttribute("href", `https://2gis.kz/search/${Q}`);
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("календарь на телефоне", () => {
  const EVENT = {
    id: "b1",
    title: "Замена масла, Nomad Auto",
    startIso: "2030-01-15T10:00:00+05:00",
    endIso: "2030-01-15T10:30:00+05:00",
    location: "Алматы, ул. Тестовая 1",
  };

  const stubShare = (impl: (data: ShareData) => Promise<void>, canShare = true) => {
    const share = vi.fn(impl);
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    Object.defineProperty(navigator, "canShare", { value: vi.fn(() => canShare), configurable: true });
    return share;
  };

  const clearShare = () => {
    // @ts-expect-error — убираем подмену из тестов
    delete navigator.share;
    // @ts-expect-error
    delete navigator.canShare;
  };

  beforeEach(() => {
    Object.assign(URL, { createObjectURL: vi.fn(() => "blob:ics"), revokeObjectURL: vi.fn() });
  });
  afterEach(clearShare);

  it("Web Share API с файлом .ics — системный лист вместо скачивания", async () => {
    setUa(IPHONE);
    const share = stubShare(async () => {});
    await addToCalendar(EVENT);
    expect(share).toHaveBeenCalledTimes(1);
    const data = share.mock.calls[0][0];
    expect(data.files?.[0]).toMatchObject({ name: "zapis-na-sto.ics", type: "text/calendar" });
    expect(data.title).toBe(EVENT.title);
    expect(assign).not.toHaveBeenCalled();
  });

  it("водитель закрыл лист «Поделиться» — это не ошибка и без запасного пути", async () => {
    setUa(ANDROID);
    stubShare(async () => {
      throw new DOMException("cancel", "AbortError");
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await addToCalendar(EVENT);
    expect(click).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it("iOS без Share API с файлами: .ics открывается в этой же вкладке (Safari предложит «Добавить в календарь»)", async () => {
    setUa(IPHONE);
    await addToCalendar(EVENT);
    expect(assign).toHaveBeenCalledWith("blob:ics");
  });

  it("iOS: Share API упал не отменой — идём запасным путём", async () => {
    setUa(IPHONE);
    stubShare(async () => {
      throw new DOMException("nope", "NotAllowedError");
    });
    await addToCalendar(EVENT);
    expect(assign).toHaveBeenCalledWith("blob:ics");
  });

  it("Android без Share API: скачивание файла", async () => {
    setUa(ANDROID);
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await addToCalendar(EVENT);
    expect(click).toHaveBeenCalledTimes(1);
    expect(assign).not.toHaveBeenCalled();
  });

  it("компьютер: обычное скачивание, Share API не трогаем", async () => {
    const share = stubShare(async () => {});
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await addToCalendar(EVENT);
    expect(click).toHaveBeenCalledTimes(1);
    expect(share).not.toHaveBeenCalled();
  });

  it("в меню на телефоне пункт .ics называется «Календарь телефона»", async () => {
    setUa(IPHONE);
    const user = userEvent.setup();
    render(<CalendarMenu event={EVENT} />);
    await user.click(screen.getByRole("button", { name: "В календарь" }));
    expect(screen.getByRole("menuitem", { name: "Календарь телефона" })).toBeInTheDocument();
  });
});
