/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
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
