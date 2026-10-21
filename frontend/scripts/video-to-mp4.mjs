#!/usr/bin/env node
/* WebM-ролики Playwright (npm run video -> tests/video/.results) -> MP4 H.264 для лендинга и мессенджеров
   (tests/video/out). Нужен ffmpeg в PATH: встроенный в Playwright умеет только VP8.
     npm run video:mp4 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const FRONTEND = path.resolve(import.meta.dirname, "..");
const RESULTS = path.join(FRONTEND, "tests", "video", ".results");
const OUT = path.join(FRONTEND, "tests", "video", "out");

// Имя ролика по папке результата Playwright (<файл сценария>-<название теста>-<проект>) и увеличение:
// телефон записан 390×844 один к одному (playwright.video.config.ts), в MP4 он 780×1688
const ROLLS = [
  { prefix: "client-booking", name: "client-booking-phone", scale: 2 },
  { prefix: "admin-calendar", name: "admin-calendar-desktop", scale: 1 },
  { prefix: "telegram-card", name: "telegram-card-phone", scale: 2 },
  { prefix: "master-phone", name: "master-phone", scale: 2 },
  { prefix: "owner-phone", name: "owner-phone", scale: 2 },
];

function fail(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

const probe = spawnSync("ffmpeg", ["-hide_banner", "-version"], { encoding: "utf8" });
if (probe.error || probe.status !== 0) {
  fail(
    [
      "ffmpeg не найден в PATH — MP4 собрать нечем.",
      "Установите его и откройте новый терминал:",
      "  Windows:  winget install Gyan.FFmpeg",
      "  macOS:    brew install ffmpeg",
      "  Linux:    sudo apt install ffmpeg",
      `WebM-ролики уже записаны и лежат в ${RESULTS}`,
    ].join("\n"),
  );
}

const webms = fs.existsSync(RESULTS)
  ? fs.readdirSync(RESULTS, { recursive: true }).filter((f) => String(f).endsWith(".webm")).map(String)
  : [];
if (webms.length === 0) fail(`В ${RESULTS} нет роликов .webm. Сначала запишите их: npm run video`);

fs.mkdirSync(OUT, { recursive: true });
for (const rel of webms) {
  const dir = rel.split(/[\\/]/)[0];
  const roll = ROLLS.find((r) => dir.startsWith(r.prefix)) ?? { name: dir.replace(/[^\w-]+/g, "_"), scale: 1 };
  const src = path.join(RESULTS, rel);
  const dst = path.join(OUT, `${roll.name}.mp4`);
  const args = [
    "-hide_banner", "-loglevel", "error", "-y", "-i", src,
    // Playwright пишет с переменной частотой кадров: ровные 30 fps проигрываются везде одинаково
    "-fps_mode", "cfr", "-r", "30",
    // Чётные стороны (их требует yuv420p) и увеличение мелкого кадра без «мыла»
    "-vf", `scale=trunc(iw*${roll.scale}/2)*2:trunc(ih*${roll.scale}/2)*2:flags=lanczos`,
    "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p",
    "-movflags", "+faststart", "-an", dst,
  ];
  const run = spawnSync("ffmpeg", args, { stdio: "inherit" });
  if (run.status !== 0) fail(`ffmpeg не смог перекодировать ${src} (код ${run.status})`);
  console.log(`OK  ${path.relative(FRONTEND, dst)}  (${(fs.statSync(dst).size / 1024 / 1024).toFixed(1)} МБ)`);
}
