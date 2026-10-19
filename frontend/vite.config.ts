/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, type HtmlTagDescriptor, type Plugin } from "vite";

/** Подмножества Onest, которые нужны любой странице: пробелы и цифры — latin, текст — cyrillic, «Қ» в переключателе
    языка «ҚАЗ» — cyrillic-ext. preload убирает мигание шрифта. latin-ext (₸) браузер качает по unicode-range сам. */
const PRELOAD_FONTS = [
  /\/onest-cyrillic-wght-normal-[\w-]+\.woff2$/,
  /\/onest-cyrillic-ext-wght-normal-[\w-]+\.woff2$/,
  /\/onest-latin-wght-normal-[\w-]+\.woff2$/,
];

/** Имена файлов шрифтов с хэшем известны только после сборки, поэтому теги добавляет плагин, а не index.html. */
function preloadFonts(): Plugin {
  return {
    name: "autoslot:preload-fonts",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        const files = Object.keys(ctx.bundle ?? {}).map((name) => `/${name}`);
        const tags = PRELOAD_FONTS.map((pattern): HtmlTagDescriptor => {
          const href = files.find((f) => pattern.test(f));
          if (!href) throw new Error(`preload-fonts: в сборке нет шрифта ${pattern}`);
          return {
            tag: "link",
            attrs: { rel: "preload", href, as: "font", type: "font/woff2", crossorigin: "" },
            injectTo: "head",
          };
        });
        return tags;
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), preloadFonts()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    port: 5173,
    // Разрешаем любые Host-заголовки — иначе Vite 6 блокирует запросы через туннели (loca.lt и т.п.)
    allowedHosts: true,
    // Проксируем API на backend — в dev не нужен CORS и не нужно знать адрес в коде
    proxy: {
      "/api": process.env.VITE_PROXY_TARGET ?? "http://127.0.0.1:8000",
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    globals: true,
    css: false,
    exclude: ["tests/e2e/**", "node_modules/**"],
  },
});
