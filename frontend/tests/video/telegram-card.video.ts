import { glideClick } from "./support/cursor";
import { expect, test } from "./support/fixtures";
import { beat } from "./support/pace";

/* Ролик «мастеру пришла заявка в Telegram» (проект phone-admin, 390×844). Приложение Telegram Playwright не снимет,
   поэтому это макет окна чата в браузере, но текст и кнопки карточки — в точном формате бота
   (backend/app/services/telegram_service.py: render_booking_message, booking_keyboard) для заявки «Айдос, 11:30»
   из client-booking.video.ts. Нажатие «Подтвердить» меняет карточку так же, как это делает бот. */

const CHAT_HTML = String.raw`<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; }
  body { font: 16px/1.4 Roboto, "Segoe UI", Arial, sans-serif; color: #000; overflow: hidden;
         background: #9fbf8f linear-gradient(160deg, #c8dcb4 0%, #a9c79a 45%, #8fb88f 100%); }
  .status { height: 26px; background: #517da2; color: #fff; font-size: 13px; display: flex;
            justify-content: space-between; align-items: center; padding: 0 14px; }
  .head { height: 56px; background: #517da2; color: #fff; display: flex; align-items: center; gap: 14px; padding: 0 12px; }
  .back { font-size: 24px; width: 20px; }
  .ava { width: 40px; height: 40px; border-radius: 50%; background: linear-gradient(135deg, #f7c843, #e9a70b);
         display: grid; place-items: center; font-weight: 700; font-size: 18px; color: #3b2a00; }
  .title b { display: block; font-size: 17px; font-weight: 600; }
  .title span { font-size: 13px; opacity: .8; }
  .chat { position: absolute; top: 82px; bottom: 104px; left: 0; right: 0; display: flex; flex-direction: column;
          justify-content: flex-end; padding: 8px 8px 10px; gap: 6px; }
  .chip { align-self: center; background: rgba(0,0,0,.22); color: #fff; font-size: 13px; padding: 3px 10px;
          border-radius: 12px; margin-bottom: 6px; }
  .msg { align-self: flex-start; max-width: 92%; }
  .bubble { background: #fff; border-radius: 14px 14px 14px 4px; padding: 7px 10px 6px; box-shadow: 0 1px 1px rgba(0,0,0,.12); }
  .bubble p { white-space: pre-wrap; }
  .bubble a { color: #2a7ab0; text-decoration: none; }
  .time { display: block; text-align: right; font-size: 12px; color: #8a9aa8; margin-top: -2px; }
  .kb { display: grid; gap: 3px; margin-top: 3px; }
  .row { display: flex; gap: 3px; }
  .btn { flex: 1; border: 0; background: rgba(60, 80, 60, .38); color: #fff; font: 500 14px Roboto, "Segoe UI", Arial, sans-serif;
         padding: 10px 6px; border-radius: 8px; text-align: center; }
  .old .bubble { opacity: 1; }
  .new { opacity: 0; transform: translateY(24px); transition: opacity .35s ease, transform .35s ease; }
  .new.show { opacity: 1; transform: none; }
  .bottom { position: absolute; left: 0; right: 0; bottom: 0; background: #fff; }
  .input { height: 48px; display: flex; align-items: center; gap: 10px; padding: 0 12px; color: #8a9aa8; border-top: 1px solid #e3e3e3; }
  .menu { background: #2f9ae0; color: #fff; font-size: 13px; padding: 4px 10px; border-radius: 14px; }
  .reply { display: flex; gap: 6px; padding: 6px; background: #f0f0f0; height: 56px; }
  .reply div { flex: 1; background: #fff; border-radius: 8px; display: grid; place-items: center; font-size: 14px;
               box-shadow: 0 1px 1px rgba(0,0,0,.15); }
  .push { position: absolute; left: 8px; right: 8px; top: -90px; background: rgba(255,255,255,.97); border-radius: 18px;
          padding: 10px 12px; display: flex; gap: 10px; box-shadow: 0 6px 24px rgba(0,0,0,.25); transition: top .4s ease; z-index: 5; }
  .push.show { top: 8px; }
  .push .ava { width: 36px; height: 36px; font-size: 16px; flex: none; }
  .push b { font-size: 14px; } .push p { font-size: 13.5px; color: #333; }
</style></head>
<body>
  <div class="status"><span>10:01</span><span>▴▴ 🔋 87%</span></div>
  <div class="head"><span class="back">←</span><div class="ava">A</div>
    <div class="title"><b>AutoSlot</b><span>бот</span></div></div>

  <div class="push" id="push"><div class="ava">A</div>
    <div><b>AutoSlot</b><p>🔔 Новая запись на СТО: Nomad Auto! Замена масла и фильтра, Сегодня 11:30</p></div></div>

  <div class="chat">
    <div class="chip">3 ноября</div>
    <div class="msg old"><div class="bubble"><p>📅 <b>Записи на сегодня — Nomad Auto</b> (03.11)

✅ <b>10:30–11:10</b> · Диагностика ходовой части
    🚗 Hyundai Elantra (456DEF02)
    👤 Марат С. · Подъёмник 1</p><span class="time">09:00</span></div></div>

    <div class="msg new" id="card">
      <div class="bubble"><p id="text">🔔 <b>Новая запись на СТО: Nomad Auto!</b>
Услуга: Замена масла и фильтра (30 мин)
Время: Сегодня, 11:30 - 12:00
Авто: Toyota Land Cruiser Prado, 777AAA02
Клиент: Айдос (+7 701 555 02 02) · <a>WhatsApp</a>
Пост: Подъёмник 1<span id="status"></span></p><span class="time" id="time">10:01</span></div>
      <div class="kb">
        <div class="row" id="actions">
          <button class="btn" id="confirm" onclick="confirmBooking()">✅ Подтвердить</button>
          <button class="btn">❌ Отклонить</button>
        </div>
        <div class="row"><button class="btn">💬 Написать в WhatsApp ↗</button></div>
      </div>
    </div>
  </div>

  <div class="bottom">
    <div class="input"><span class="menu">☰ Меню</span><span>Сообщение</span></div>
    <div class="reply"><div>🔑 Вход в админку</div><div>📅 Расписание</div></div>
  </div>
<script>
  function arrive() {
    document.getElementById("push").classList.add("show");
    document.getElementById("card").classList.add("show");
    setTimeout(() => document.getElementById("push").classList.remove("show"), 2200);
  }
  function confirmBooking() {
    document.getElementById("status").innerHTML = "\n\n<b>✅ Подтвердил Ерлан</b>";
    document.getElementById("time").textContent = "изменено 10:02";
    document.getElementById("actions").innerHTML =
      '<button class="btn">🏁 Выполнено</button><button class="btn">🚫 Отменить</button>';
  }
</script>
</body></html>`;

test("мастер: заявка приходит в Telegram и подтверждается одной кнопкой", async ({ page }) => {
  await page.route("**/__telegram-demo", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: CHAT_HTML }));
  await page.goto("/__telegram-demo");
  await beat(page, 900);

  await page.evaluate(() => (window as unknown as { arrive: () => void }).arrive());
  await beat(page, 3200); // уведомление сверху и карточка в чате

  await glideClick(page, page.getByRole("button", { name: "✅ Подтвердить" }));
  await expect(page.getByText("✅ Подтвердил Ерлан")).toBeVisible();
  await beat(page, 2500);
});
