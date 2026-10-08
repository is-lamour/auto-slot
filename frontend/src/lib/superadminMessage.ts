import type { SuperadminOrgCreated } from "@/types";

/** Сообщение владельцу нового СТО для WhatsApp: ссылки и три шага. */
export function ownerMessage(org: Pick<SuperadminOrgCreated, "name" | "booking_url" | "bind_url" | "bind_group_url">): string {
  const lines = [
    `Здравствуйте! Онлайн-запись для «${org.name}» готова.`,
    "",
    "1️⃣ Ссылка для ваших клиентов. Разместите её в 2ГИС, Instagram и статусе WhatsApp:",
    org.booking_url,
    "",
    "2️⃣ Подключите Telegram-бота. Он будет присылать новые записи с кнопками «Подтвердить» и «Отклонить».",
  ];
  if (org.bind_group_url) lines.push("Для рабочей группы мастеров (рекомендуем):", org.bind_group_url);
  if (org.bind_url) lines.push("Или для личного чата:", org.bind_url);
  if (org.bind_group_url && org.bind_url) lines.push("Нужна только одна из двух ссылок: после первой привязки вторая перестанет работать.");
  lines.push(
    "",
    "3️⃣ Откройте бота в личных сообщениях и отправьте /login — бот пришлёт ссылку в панель управления. Там добавьте услуги, цены и график работы.",
    "",
    "Если что-то непонятно — напишите нам, поможем.",
  );
  return lines.join("\n");
}

/** Ссылка «Открыть в WhatsApp» с готовым текстом. phone — E.164 (+77011234567). */
export const whatsappLink = (phone: string, text: string) =>
  `https://wa.me/${phone.replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;
