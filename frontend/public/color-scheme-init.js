/* Ставит цветовую схему на <html> ДО отрисовки, чтобы не было белой/чёрной вспышки при загрузке.
   Подключается обычным <script src> в <head>: инлайн-скрипты запрещены CSP (script-src 'self').
   Логика обязана совпадать с src/lib/colorScheme.ts (ключ, значения, цвета theme-color) — это проверяет
   src/test/color-scheme.test.tsx. Файл намеренно без импортов и без современного синтаксиса. */
(function () {
  var COLORS = { light: "#eeeff0", dark: "#121416" };
  var scheme = "system";
  try {
    var stored = localStorage.getItem("autoslot_color_scheme");
    if (stored === "light" || stored === "dark" || stored === "system") scheme = stored;
  } catch (e) {}
  var dark = scheme === "dark";
  if (scheme === "system") {
    try {
      dark = !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    } catch (e) {}
  }
  var resolved = dark ? "dark" : "light";
  document.documentElement.setAttribute("data-color-scheme", resolved);
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.removeAttribute("media");
    meta.setAttribute("content", COLORS[resolved]);
  }
})();
