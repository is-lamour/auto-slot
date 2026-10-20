import type { Locator, Page } from "@playwright/test";

/* Курсор для записи видео. Playwright указатель не рисует: в ролике клики выглядели бы как «сами нажалось».
   pointer — стрелка для десктопа, touch — полупрозрачный «палец» для телефона. Оба не перехватывают события
   (pointer-events: none) и живут поверх страницы; при клике расходится волна. */

export type CursorKind = "pointer" | "touch";

const CURSOR_ID = "__video-cursor";
const POSITION_KEY = "__video-cursor-position";

/** Подключает курсор ко всем документам страницы (переживает переходы: позиция хранится в sessionStorage). */
export async function installCursor(page: Page, kind: CursorKind = "pointer"): Promise<void> {
  await page.addInitScript(
    ({ kind, id, positionKey }) => {
      const arrow =
        '<svg width="28" height="34" viewBox="0 0 28 34" xmlns="http://www.w3.org/2000/svg">' +
        '<path d="M3 2.5v24.2l6.3-5.9 4.1 9.7 4.9-2.1-4.1-9.6h8.7z" fill="#111827" stroke="#ffffff" ' +
        'stroke-width="2.2" stroke-linejoin="round"/></svg>';
      const install = () => {
        if (document.getElementById(id)) return;
        const style = document.createElement("style");
        style.textContent = `
          #${id} { position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none; opacity: 0;
            transition: opacity .2s ease; will-change: transform; }
          #${id}.pointer { margin: -3px 0 0 -3px; filter: drop-shadow(0 2px 4px rgba(0,0,0,.35)); }
          #${id}.touch { width: 44px; height: 44px; margin: -22px 0 0 -22px; border-radius: 50%;
            background: rgba(17,24,39,.28); border: 2px solid rgba(255,255,255,.9);
            box-shadow: 0 2px 10px rgba(0,0,0,.25); transition: opacity .2s ease, scale .12s ease; }
          #${id}.touch.down { scale: .82; background: rgba(17,24,39,.42); }
          #${id}.pointer.down svg { scale: .9; transform-origin: 3px 3px; }
          .${id}-ripple { position: fixed; z-index: 2147483646; pointer-events: none; width: 16px; height: 16px;
            margin: -8px 0 0 -8px; border-radius: 50%; border: 3px solid rgba(37,99,235,.85);
            animation: ${id}-ripple .55s ease-out forwards; }
          @keyframes ${id}-ripple { from { transform: scale(.4); opacity: 1; } to { transform: scale(3.6); opacity: 0; } }`;
        const cursor = document.createElement("div");
        cursor.id = id;
        cursor.className = kind;
        cursor.setAttribute("aria-hidden", "true");
        if (kind === "pointer") cursor.innerHTML = arrow;
        document.documentElement.append(style, cursor);

        const place = (x: number, y: number) => {
          cursor.style.transform = `translate(${x}px, ${y}px)`;
          cursor.style.opacity = "1";
          try {
            sessionStorage.setItem(positionKey, JSON.stringify({ x, y }));
          } catch {
            /* без sessionStorage курсор просто появится при первом движении */
          }
        };
        try {
          const saved = JSON.parse(sessionStorage.getItem(positionKey) ?? "null");
          // После перехода стрелка остаётся на месте; палец к этому моменту уже поднят
          if (saved && kind === "pointer") place(saved.x, saved.y);
        } catch {
          /* нет сохранённой позиции */
        }
        document.addEventListener("mousemove", (e) => place(e.clientX, e.clientY), true);
        document.addEventListener(
          "mousedown",
          (e) => {
            cursor.classList.add("down");
            const ripple = document.createElement("div");
            ripple.className = `${id}-ripple`;
            ripple.style.left = `${e.clientX}px`;
            ripple.style.top = `${e.clientY}px`;
            document.documentElement.append(ripple);
            setTimeout(() => ripple.remove(), 700);
          },
          true,
        );
        // Палец не висит над экраном: после касания и после остановки точка гаснет и не закрывает текст, который
        // вводят или читают. Следующее движение (glideTo) снова её показывает
        let lift: ReturnType<typeof setTimeout> | undefined;
        const liftAfter = (ms: number) => {
          clearTimeout(lift);
          if (kind === "touch") lift = setTimeout(() => (cursor.style.opacity = "0"), ms);
        };
        document.addEventListener("mousemove", () => liftAfter(700), true);
        document.addEventListener("mousedown", () => clearTimeout(lift), true);
        document.addEventListener(
          "mouseup",
          () => {
            cursor.classList.remove("down");
            liftAfter(450);
          },
          true,
        );
      };
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", install);
      else install();
    },
    { kind, id: CURSOR_ID, positionKey: POSITION_KEY },
  );
}

/** Где курсор сейчас (у Playwright позиции мыши не узнать) — для плавного движения от последней точки. */
const positions = new WeakMap<Page, { x: number; y: number }>();

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** Плавно ведёт курсор к центру элемента: steps шагов mouse.move с замедлением в начале и в конце пути. */
export async function glideTo(page: Page, locator: Locator, steps = 25): Promise<void> {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error(`glideTo: элемент не виден на экране — ${locator}`);
  const to = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
  const viewport = page.viewportSize() ?? { width: 1280, height: 720 };
  const from = positions.get(page) ?? { x: Math.round(viewport.width * 0.6), y: Math.round(viewport.height * 0.7) };
  for (let i = 1; i <= steps; i++) {
    const k = easeInOut(i / steps);
    await page.mouse.move(from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k);
  }
  positions.set(page, to);
}

/** Плавное движение к элементу и клик в его центр (вместо мгновенного прыжка locator.click). */
export async function glideClick(page: Page, locator: Locator, steps = 25): Promise<void> {
  await glideTo(page, locator, steps);
  await page.mouse.down();
  await page.mouse.up();
}
