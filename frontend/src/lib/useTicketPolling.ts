import { useEffect, useRef } from "react";
import { getTicket } from "@/api/public";
import type { BookingPublic, BookingStatus } from "@/types";

export const TICKET_POLL_MS = 30_000;

/** Пока заявка ждёт подтверждения, раз в 30 секунд перечитывает талон: клиент видит «Вы записаны»,
    не обновляя страницу. Скрытая вкладка не опрашивается; при возврате на неё статус проверяется сразу.
    Сбой запроса не показываем — следующая попытка через те же 30 секунд. */
export function useTicketPolling(
  slug: string,
  token: string | undefined,
  status: BookingStatus | undefined,
  onUpdate: (booking: BookingPublic) => void,
) {
  const latest = useRef(onUpdate);
  latest.current = onUpdate;

  useEffect(() => {
    if (!token || status !== "pending") return;
    let alive = true;
    const check = () => {
      if (document.hidden) return;
      getTicket(slug, token)
        .then((booking) => alive && booking.status !== "pending" && latest.current(booking))
        .catch(() => {});
    };
    const id = setInterval(check, TICKET_POLL_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      alive = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", check);
    };
  }, [slug, token, status]);
}
