/* Открыть виджет на телефоне: vite + Cloudflare quick tunnel + QR-код в консоли.
   Без аккаунта, без пароля-заглушки (в отличие от localtunnel). Запуск:
     npm run mobile:tunnel         — dev-сервер (горячая перезагрузка), порт 5173
     npm run mobile:tunnel:build   — сборка + vite preview (стабильнее через туннель), порт 4173
     npm run mobile:tunnel:docker  — то же + backend в Docker получает ADMIN_BASE_URL = адрес туннеля
                                     (его запускает run-mobile-test.cmd; ссылки входа из бота ведут на туннель)
   Backend запускается отдельно: vite проксирует /api на VITE_PROXY_TARGET (по умолчанию http://127.0.0.1:8000). */
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import qrcode from "qrcode-terminal";
import { bin, install, tunnel } from "cloudflared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const build = process.argv.includes("--build");
const dockerBackend = process.argv.includes("--docker-backend");
const port = build ? 4173 : 5173;
const vite = path.join(root, "node_modules", "vite", "bin", "vite.js");
const proxyTarget = process.env.VITE_PROXY_TARGET ?? "http://127.0.0.1:8000";

const log = (msg) => console.log(`\n▶ ${msg}`);

/** GET на локальный сервер с чужим Host — как придёт из туннеля. Возвращает HTTP-статус или null, если порт пуст. */
function probe(targetPort, host = "probe.trycloudflare.com", timeoutMs = 2000) {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port: targetPort, path: "/", headers: { host }, timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(null));
  });
}

async function waitReady(targetPort, timeoutMs = 90_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if ((await probe(targetPort, "localhost")) === 200) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Сервер на порту ${targetPort} не ответил за ${timeoutMs / 1000} с`);
}

async function waitBackend(timeoutMs = 90_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const res = await fetch(`${proxyTarget}/health`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Backend (${proxyTarget}) не ответил за ${timeoutMs / 1000} с после перезапуска`);
}

let viteProc = null;
let cfTunnel = null;
const shutdown = (code = 0) => {
  try {
    cfTunnel?.stop();
  } catch {}
  viteProc?.kill();
  process.exit(code);
};
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

async function main() {
  // 1. Сервер vite: переиспользуем уже запущенный на этом порту, если он пускает чужие Host (allowedHosts)
  const existing = await probe(port);
  if (existing === 200) {
    log(`На порту ${port} уже работает сервер — используем его`);
  } else if (existing !== null) {
    throw new Error(
      `Порт ${port} занят сервером, который не пускает туннельный хост (HTTP ${existing}). ` +
        `Остановите его (старый vite без allowedHosts) и запустите команду снова.`,
    );
  } else {
    if (build) {
      log("Сборка фронтенда (npm run build)…");
      const r = spawnSync(process.execPath, [vite, "build"], { cwd: root, stdio: "inherit" });
      if (r.status !== 0) throw new Error("Сборка не прошла — туннель не запускаем");
    }
    log(build ? `vite preview на порту ${port}…` : `vite dev на порту ${port}…`);
    const args = [vite, ...(build ? ["preview"] : []), "--host", "--port", String(port), "--strictPort"];
    viteProc = spawn(process.execPath, args, { cwd: root, stdio: ["ignore", "inherit", "inherit"] });
    viteProc.on("exit", (code) => {
      console.error(`vite остановился (код ${code})`);
      shutdown(code ?? 1);
    });
    await waitReady(port);
  }

  // 2. Предупреждение, если backend не поднят (страница откроется, но запросы к API упадут)
  try {
    await fetch(proxyTarget, { signal: AbortSignal.timeout(2000) });
  } catch {
    console.warn(`\n⚠ Backend (${proxyTarget}) не отвечает — страница откроется, но запись работать не будет.`);
  }

  // 3. Туннель
  if (!existsSync(bin)) {
    log("Скачиваю cloudflared…");
    await install(bin);
  }
  log("Поднимаю туннель Cloudflare…");
  cfTunnel = tunnel(["tunnel", "--url", `http://127.0.0.1:${port}`, "--no-autoupdate"]);
  cfTunnel.on("error", (e) => {
    console.error("cloudflared:", e.message);
    shutdown(1);
  });
  cfTunnel.on("exit", (code) => {
    console.error(`cloudflared остановился (код ${code})`);
    shutdown(code ?? 1);
  });
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Туннель не поднялся за 60 с (проверьте интернет / прокси)")), 60_000);
    cfTunnel.once("url", (u) => {
      clearTimeout(timer);
      resolve(u);
    });
  });

  // 3a. Backend в Docker должен знать адрес туннеля: по ADMIN_BASE_URL бот строит ссылку входа /admin/auth
  if (dockerBackend) {
    log(`Перезапускаю backend с ADMIN_BASE_URL=${url}…`);
    const r = spawnSync("docker", ["compose", "up", "-d", "backend"], {
      cwd: path.resolve(root, ".."),
      env: { ...process.env, ADMIN_BASE_URL: url },
      stdio: "inherit",
    });
    if (r.status !== 0) throw new Error("docker compose up -d backend завершился с ошибкой");
    await waitBackend();
  }

  // 4. Туннель сразу после выдачи URL ещё может отдавать 530 — дождёмся реального ответа через интернет
  for (let i = 0; i < 20; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (res.ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }

  console.log("\nНаведите камеру телефона на QR-код:\n");
  qrcode.generate(url, { small: false });
  console.log(`\n  ${url}\n`);
  console.log(`  Виджет СТО:   ${url}/b/nomad-auto`);
  console.log(`  Вход мастера: ${url}/admin/login`);
  console.log(`  Суперадмин:   ${url}/superadmin/login\n`);
  console.log("  Ctrl+C — остановить сервер и туннель.\n");
}

main().catch((e) => {
  console.error(`\n✖ ${e.message}`);
  shutdown(1);
});
