import { screen } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";

/** Вторичные действия строки живут в меню «•••»: открыть его и выбрать пункт. owner — название СТО или сети. */
export async function pickAction(u: ReturnType<typeof userEvent.setup>, owner: string, item: string | RegExp) {
  await u.click(await screen.findByRole("button", { name: `Действия: ${owner}` }));
  await u.click(await screen.findByRole("menuitem", { name: item }));
}

/** Названия пунктов открытого меню (для проверок «чего в меню нет / что есть») */
export async function openMenu(u: ReturnType<typeof userEvent.setup>, owner: string) {
  await u.click(await screen.findByRole("button", { name: `Действия: ${owner}` }));
  return screen.findByRole("menu");
}
