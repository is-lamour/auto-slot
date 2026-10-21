import { screen } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";

/** Отмечает галочку согласия на обработку персональных данных (форма записи, приглашение), если она ещё не стоит:
    после ошибки сервера форма отправляется повторно, и второй клик снял бы отметку. */
export async function agree(user: ReturnType<typeof userEvent.setup>) {
  const box = screen.getByRole<HTMLInputElement>("checkbox", { name: /персональных данных/ });
  if (!box.checked) await user.click(box);
}
