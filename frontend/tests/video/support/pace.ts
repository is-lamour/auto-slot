import type { Locator, Page } from "@playwright/test";

/** Пауза, чтобы зритель успел прочитать экран. Таймер Node: page.clock.setFixedTime его не останавливает. */
export const beat = (page: Page, ms = 800): Promise<void> => page.waitForTimeout(ms);

/** Ввод «как человек»: по символу с задержкой. Поле должно быть в фокусе (после glideClick по нему). */
export async function typeSlow(locator: Locator, text: string, delay = 90): Promise<void> {
  await locator.pressSequentially(text, { delay });
}
