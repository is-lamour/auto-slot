#!/usr/bin/env node
/* Вертикальный промо-ролик для владельцев и мастеров СТО (1080×1920, до 60 с, MP4 H.264 + AAC)
   из сценариев `npm run video` (tests/video/.results): клиент записывается, заявка приходит мастеру в Telegram,
   мастер и владелец в админке с телефона. Подписи на русском и казахском, шрифт Onest (как в приложении),
   спокойная фоновая музыка синтезируется здесь же (без чужих треков и лицензий).
     npm run video && npm run video:promo   ->   tests/video/out/autoslot-promo.mp4
   Нужен ffmpeg в PATH (как и для video:mp4). */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const FRONTEND = path.resolve(import.meta.dirname, "..");
const RESULTS = path.join(FRONTEND, "tests", "video", ".results");
const OUT_FILE = path.join(FRONTEND, "tests", "video", "out", "autoslot-promo.mp4");
const FONT_CSS = path.join(FRONTEND, "node_modules", "@fontsource-variable", "onest", "index.css");

const W = 1080;
const H = 1920;
const FPS = 30;
const XFADE = 0.4; // переход между сценами, с
// Экран телефона в кадре: запись 390×844, увеличена в ~1.77 раза; сверху место под подписи
const SCREEN = { x: 194, y: 372, w: 692, h: 1498, r: 40 };

const ROLE = {
  client: "Клиент",
  master: "Мастер · Шебер",
  owner: "Владелец · Иесі",
};

/* Сцены: from / to — секунды исходного ролика, speed — ускорение. Таймкоды подобраны под сценарии
   tests/video/*.video.ts; поменяли паузы в сценарии — сверьте здесь. */
const SCENES = [
  { card: "intro", dur: 2.8 },
  {
    src: "client-booking",
    role: ROLE.client,
    parts: [
      { from: 0.4, to: 5.0, speed: 1.4, ru: "Клиент выбирает услугу — цена видна сразу", kk: "Клиент қызметті таңдайды — бағасы бірден көрінеді" },
      { from: 5.0, to: 13.0, speed: 2.2, ru: "Только свободное время — без накладок", kk: "Тек бос уақыт — қабаттасусыз" },
      { from: 13.0, to: 35.0, speed: 5, ru: "Телефон, авто и госномер", kk: "Телефон, көлік және мемлекеттік нөмір" },
      { from: 35.0, to: 43.0, speed: 2, ru: "Русский и казахский — в один тап", kk: "Орыс және қазақ тілдері — бір түртумен" },
      { from: 43.0, to: 60.0, speed: 3, ru: "Заявка отправлена, у клиента — талон", kk: "Өтінім жіберілді, клиентте — талон" },
    ],
  },
  {
    src: "telegram-card",
    role: ROLE.master,
    parts: [
      { from: 0.8, to: 5.6, speed: 1.5, ru: "Мастеру сразу приходит заявка в Telegram", kk: "Шеберге өтінім бірден Telegram-ға келеді" },
      { from: 5.6, to: 10.4, speed: 1.6, ru: "Подтвердить — одной кнопкой", kk: "Бір батырмамен растау" },
    ],
  },
  {
    src: "master-phone",
    role: ROLE.master,
    parts: [
      { from: 1.0, to: 10.6, speed: 2.4, ru: "Все записи дня — по постам", kk: "Күннің барлық жазбалары — посттар бойынша" },
      { from: 10.6, to: 43.2, speed: 5.5, ru: "Клиент позвонил? Запись в пару касаний", kk: "Клиент қоңырау шалды ма? Бірнеше түртумен жазыңыз" },
    ],
  },
  {
    src: "owner-phone",
    role: ROLE.owner,
    parts: [
      { from: 0.5, to: 8.5, speed: 3, ru: "Услуги и цены — управляете сами", kk: "Қызметтер мен бағаларды өзіңіз басқарасыз" },
      { from: 9.0, to: 18.5, speed: 2.6, ru: "Посты и график работы", kk: "Посттар мен жұмыс кестесі" },
      { from: 18.5, to: 24.5, speed: 2.4, ru: "Команда и права доступа", kk: "Команда және кіру құқықтары" },
      { from: 24.5, to: 40.4, speed: 3.2, ru: "История и выгрузка в Excel", kk: "Тарих және Excel-ге жүктеу" },
    ],
  },
  { card: "outro", dur: 5.0 },
];

function fail(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

function ffmpeg(args, what) {
  const run = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: "inherit" });
  if (run.error || run.status !== 0) fail(`ffmpeg не смог ${what} (код ${run.status ?? run.error})`);
}

const probe = spawnSync("ffmpeg", ["-hide_banner", "-version"], { encoding: "utf8" });
if (probe.error || probe.status !== 0) fail("ffmpeg не найден в PATH: winget install Gyan.FFmpeg (см. npm run video:mp4)");

function findWebm(prefix) {
  const dir = fs.existsSync(RESULTS) ? fs.readdirSync(RESULTS).find((d) => d.startsWith(prefix)) : undefined;
  const file = dir && path.join(RESULTS, dir, "video.webm");
  if (!file || !fs.existsSync(file)) fail(`Нет записи «${prefix}» в ${RESULTS}. Сначала: npm run video`);
  return file;
}

const sources = Object.fromEntries(SCENES.filter((s) => s.src).map((s) => [s.src, findWebm(s.src)]));
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), "autoslot-promo-"));
const work = (name) => path.join(WORK, name);

/* ---------- Графика: фон, рамка телефона, подписи, заставка и финал (HTML -> PNG) ---------- */

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const BG = `radial-gradient(1100px 700px at 50% -8%, rgba(245, 184, 0, .30), transparent 70%),
            radial-gradient(900px 600px at 50% 112%, rgba(245, 184, 0, .12), transparent 70%),
            linear-gradient(180deg, #14161b 0%, #1c1f26 100%)`;

const page = (body, { transparent = false } = {}) => `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="${pathToFileURL(FONT_CSS).href}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${W}px; height: ${H}px; overflow: hidden; }
  body { font-family: "Onest Variable", "Segoe UI", sans-serif; color: #fff; position: relative;
         background: ${transparent ? "transparent" : BG}; }
  .chip { display: inline-block; background: #f5b800; color: #1a1400; font-weight: 700; font-size: 28px;
          letter-spacing: .04em; text-transform: uppercase; padding: 8px 20px; border-radius: 999px; }
  .ru { font-weight: 750; font-size: 56px; line-height: 1.12; letter-spacing: -.01em; }
  .kk { font-weight: 500; font-size: 34px; line-height: 1.22; color: #ffd45c; }
  .logo { display: inline-flex; align-items: center; gap: 22px; font-weight: 800; font-size: 64px; letter-spacing: -.02em; }
  .logo i { width: 96px; height: 96px; border-radius: 26px; background: #f5b800; color: #1a1400; font-style: normal;
            display: grid; place-items: center; font-size: 60px; }
  .center { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center;
            justify-content: center; text-align: center; padding: 0 70px; gap: 26px; }
</style></head><body>${body}</body></html>`;

const holeBox = `left:${SCREEN.x}px; top:${SCREEN.y}px; width:${SCREEN.w}px; height:${SCREEN.h}px; border-radius:${SCREEN.r}px;`;
// Фон с «дыркой» под экран: всё вне скруглённого экрана закрашено, видео подкладывается снизу
const FRAME = page(
  `<svg width="${W}" height="${H}" style="position:absolute;inset:0">
     <defs><mask id="m"><rect width="${W}" height="${H}" fill="#fff"/>
       <rect x="${SCREEN.x}" y="${SCREEN.y}" width="${SCREEN.w}" height="${SCREEN.h}" rx="${SCREEN.r}" fill="#000"/></mask></defs>
     <foreignObject width="${W}" height="${H}" mask="url(#m)"><div style="width:${W}px;height:${H}px;background:${BG.replace(/\n/g, " ")}"></div></foreignObject>
     <rect x="${SCREEN.x - 9}" y="${SCREEN.y - 9}" width="${SCREEN.w + 18}" height="${SCREEN.h + 18}" rx="${SCREEN.r + 9}"
           fill="none" stroke="#30343c" stroke-width="18" mask="url(#m)"/>
     <rect x="${SCREEN.x - 18}" y="${SCREEN.y - 18}" width="${SCREEN.w + 36}" height="${SCREEN.h + 36}" rx="${SCREEN.r + 18}"
           fill="none" stroke="#454a54" stroke-width="2"/>
   </svg>`,
  { transparent: true },
);

// Плашка роли стоит всю сцену, под ней меняется только текст — так подпись не мигает целиком
const CHIP = (role) => page(`<span class="chip" style="position:absolute; left:60px; top:52px">${esc(role)}</span>`, { transparent: true });
const CAPTION = (ru, kk) =>
  page(
    `<div style="position:absolute; left:60px; right:60px; top:122px; display:flex; flex-direction:column; gap:12px">
       <div class="ru">${esc(ru)}</div>
       <div class="kk">${esc(kk)}</div>
     </div>`,
    { transparent: true },
  );

const CARDS = {
  intro: [
    page(""),
    page(
      `<div class="center" style="justify-content:flex-start; padding-top:560px">
         <div class="logo"><i>A</i>AutoSlot</div>
         <div class="ru" style="font-size:82px; margin-top:40px">Онлайн-запись<br>для СТО</div>
         <div class="kk" style="font-size:44px">Автосервистерге онлайн-жазылу</div>
       </div>`,
      { transparent: true },
    ),
    page(
      `<div class="center" style="justify-content:flex-start; padding-top:1180px">
         <div class="ru" style="font-size:48px; font-weight:600">Клиенты записываются сами — 24/7</div>
         <div class="kk" style="font-size:36px">Клиенттер өздері жазылады — тәулік бойы</div>
       </div>`,
      { transparent: true },
    ),
  ],
  outro: [
    page(""),
    page(
      `<div class="center" style="justify-content:flex-start; padding-top:430px">
         <div class="logo"><i>A</i>AutoSlot</div>
         <div class="ru" style="font-size:96px; margin-top:60px">14 дней бесплатно</div>
         <div class="kk" style="font-size:52px">14 күн тегін</div>
         <div class="ru" style="font-size:44px; font-weight:500; margin-top:20px">Подключим и настроим за вас</div>
         <div class="kk" style="font-size:34px">Қосып, баптап береміз</div>
       </div>`,
      { transparent: true },
    ),
    page(
      `<div class="center" style="justify-content:flex-start; padding-top:1290px; gap:18px">
         <div style="font-weight:800; font-size:64px; color:#f5b800">autoslot.kz</div>
         <div style="font-size:42px; font-weight:600">WhatsApp +7 707 650 1190</div>
         <div style="font-size:42px; font-weight:600">Telegram @is_bss</div>
       </div>`,
      { transparent: true },
    ),
  ],
};

async function renderGraphics() {
  const browser = await chromium.launch();
  const tab = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const shot = async (html, name) => {
    const file = work(`${name}.html`);
    fs.writeFileSync(file, html);
    await tab.goto(pathToFileURL(file).href);
    await tab.evaluate(() => document.fonts.ready);
    await tab.screenshot({ path: work(`${name}.png`), omitBackground: true });
    return work(`${name}.png`);
  };
  await shot(FRAME, "frame");
  for (const [i, scene] of SCENES.entries()) {
    if (scene.card) {
      for (const [k, html] of CARDS[scene.card].entries()) await shot(html, `s${i}-layer${k}`);
    } else {
      await shot(CHIP(scene.role), `s${i}-chip`);
      for (const [k, p] of scene.parts.entries()) await shot(CAPTION(p.ru, p.kk), `s${i}-cap${k}`);
    }
  }
  await browser.close();
}

/* ---------- Музыка: спокойный синт-луп 96 BPM (пэд, бас, арпеджио, лёгкий ритм), WAV 44.1 кГц ---------- */

function synthMusic(seconds, file) {
  const sr = 44100;
  const n = Math.ceil(seconds * sr);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const beat = 60 / 96;
  const bar = beat * 4;
  const hz = (m) => 440 * 2 ** ((m - 69) / 12);
  // Cmaj7 – Am7 – Fmaj7 – G6: [бас, ноты пэда...]
  const chords = [
    [36, 55, 60, 64, 71],
    [33, 52, 57, 60, 67],
    [29, 53, 57, 60, 64],
    [31, 55, 59, 62, 64],
  ];
  const add = (start, len, fn, pan = 0) => {
    const s0 = Math.max(0, Math.floor(start * sr));
    const s1 = Math.min(n, Math.floor((start + len) * sr));
    const gl = Math.cos(((pan + 1) * Math.PI) / 4);
    const gr = Math.sin(((pan + 1) * Math.PI) / 4);
    for (let s = s0; s < s1; s++) {
      const v = fn((s - s0) / sr);
      L[s] += v * gl;
      R[s] += v * gr;
    }
  };
  // Арпеджио идёт через простое эхо (3/8 доли), поэтому копим его отдельно
  const arpL = new Float32Array(n);
  const arpR = new Float32Array(n);
  const addArp = (start, f, pan) => {
    const s0 = Math.floor(start * sr);
    const len = Math.floor(0.9 * sr);
    for (let k = 0; k < len && s0 + k < n; k++) {
      const t = k / sr;
      const env = Math.min(1, t / 0.006) * Math.exp(-t / 0.26);
      const v = env * (Math.sin(2 * Math.PI * f * t) + 0.22 * Math.sin(4 * Math.PI * f * t) + 0.06 * Math.sin(6 * Math.PI * f * t));
      arpL[s0 + k] += v * 0.06 * (1 - pan);
      arpR[s0 + k] += v * 0.06 * (1 + pan);
    }
  };

  const bars = Math.ceil(seconds / bar) + 1;
  let noiseSeed = 1;
  const noise = () => ((noiseSeed = (noiseSeed * 1103515245 + 12345) & 0x7fffffff) / 0x3fffffff) - 1;
  for (let b = 0; b < bars; b++) {
    const t0 = b * bar;
    const [bass, ...pad] = chords[b % 4];
    for (const [i, m] of pad.entries()) {
      const f = hz(m);
      add(t0, bar + 1.2, (t) => {
        const env = Math.min(1, t / 0.7) * (t > bar ? Math.exp(-(t - bar) / 0.35) : 1);
        return env * 0.028 * (Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(2 * Math.PI * f * 1.003 * t + 1));
      }, (i - 1.5) * 0.35);
    }
    for (const off of [0, 2 * beat]) {
      const f = hz(bass);
      add(t0 + off, 2 * beat, (t) => Math.min(1, t / 0.01) * Math.exp(-t / 0.9) * 0.11 * (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t)));
    }
    if (b >= 1) {
      const order = [0, 1, 2, 3, 2, 1, 0, 1];
      for (let k = 0; k < 8; k++) addArp(t0 + (k * beat) / 2, hz(pad[order[k]] + 12), k % 2 ? 0.35 : -0.35);
    }
    if (b >= 2) {
      for (const off of [0, 2 * beat]) {
        add(t0 + off, 0.4, (t) => {
          const f = 45 + 70 * Math.exp(-t / 0.04);
          return Math.exp(-t / 0.16) * 0.16 * Math.sin(2 * Math.PI * f * t);
        });
      }
      for (let k = 0; k < 4; k++) {
        let prev = 0;
        add(t0 + k * beat + beat / 2, 0.08, (t) => {
          const x = noise();
          const hp = x - prev;
          prev = x;
          return Math.exp(-t / 0.022) * 0.018 * hp;
        }, 0.2);
      }
    }
  }
  const delay = Math.floor(((3 * beat) / 4) * sr);
  for (let s = delay; s < n; s++) {
    arpL[s] += arpR[s - delay] * 0.3;
    arpR[s] += arpL[s - delay] * 0.3;
  }
  let peak = 0;
  for (let s = 0; s < n; s++) {
    L[s] += arpL[s];
    R[s] += arpR[s];
    peak = Math.max(peak, Math.abs(L[s]), Math.abs(R[s]));
  }
  const gain = 0.5 / peak; // пик -6 dBFS; громкость под видео задаёт финальный микс
  const pcm = Buffer.alloc(44 + n * 4);
  pcm.write("RIFF", 0);
  pcm.writeUInt32LE(36 + n * 4, 4);
  pcm.write("WAVEfmt ", 8);
  pcm.writeUInt32LE(16, 16);
  pcm.writeUInt16LE(1, 20);
  pcm.writeUInt16LE(2, 22);
  pcm.writeUInt32LE(sr, 24);
  pcm.writeUInt32LE(sr * 4, 28);
  pcm.writeUInt16LE(4, 32);
  pcm.writeUInt16LE(16, 34);
  pcm.write("data", 36);
  pcm.writeUInt32LE(n * 4, 40);
  for (let s = 0; s < n; s++) {
    pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[s] * gain)) * 32767), 44 + s * 4);
    pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[s] * gain)) * 32767), 46 + s * 4);
  }
  fs.writeFileSync(file, pcm);
}

/* ---------- Сцены -> промежуточные MP4 1080×1920 ---------- */

const fix = (x) => x.toFixed(3);
const sceneDur = (s) => (s.card ? s.dur : s.parts.reduce((acc, p) => acc + (p.to - p.from) / p.speed, 0));
const image = (file, dur) => ["-framerate", String(FPS), "-loop", "1", "-t", fix(dur), "-i", file];
const encodeOut = (dur, file) => ["-t", fix(dur), "-r", String(FPS), "-c:v", "libx264", "-preset", "medium", "-crf", "12", "-pix_fmt", "yuv420p", file];

function renderCard(i, scene) {
  const d = scene.dur;
  const inputs = [0, 1, 2].flatMap((k) => image(work(`s${i}-layer${k}.png`), d));
  // Первый слой (фон) сразу, второй проявляется и чуть всплывает, третий — следом
  const fc = [
    `[1:v]format=rgba,fade=t=in:st=0.15:d=0.6:alpha=1[a]`,
    `[2:v]format=rgba,fade=t=in:st=${scene.card === "intro" ? 0.9 : 1.1}:d=0.6:alpha=1[b]`,
    `[0:v][a]overlay=x=0:y='max(0,40-80*t)'[v1]`,
    `[v1][b]overlay=0:0,format=yuv420p[v]`,
  ].join(";");
  ffmpeg([...inputs, "-filter_complex", fc, "-map", "[v]", ...encodeOut(d, work(`scene${i}.mp4`))], `собрать сцену ${scene.card}`);
}

function renderRoll(i, scene) {
  const d = sceneDur(scene);
  const inputs = ["-i", sources[scene.src], ...image(work("frame.png"), d), ...image(work(`s${i}-chip.png`), d)];
  scene.parts.forEach((_, k) => inputs.push(...image(work(`s${i}-cap${k}.png`), d)));
  const fc = [];
  scene.parts.forEach((p, k) => fc.push(`[0:v]trim=${p.from}:${p.to},setpts=(PTS-STARTPTS)/${p.speed},fps=${FPS}[p${k}]`));
  fc.push(
    `${scene.parts.map((_, k) => `[p${k}]`).join("")}concat=n=${scene.parts.length}:v=1:a=0,` +
      `scale=${SCREEN.w}:${SCREEN.h}:flags=lanczos,setsar=1[vid]`,
  );
  fc.push(
    `color=c=black:s=${W}x${H}:r=${FPS}:d=${fix(d)}[base]`,
    `[base][vid]overlay=${SCREEN.x}:${SCREEN.y}[v0]`,
    `[v0][1:v]overlay=0:0[v1]`,
    `[v1][2:v]overlay=0:0[w0]`,
  );
  let at = 0;
  let last = "w0";
  scene.parts.forEach((p, k) => {
    const len = (p.to - p.from) / p.speed;
    // Смена текста: старый гаснет за 0.12 с до границы части, новый проявляется сразу после неё
    const fades = [k > 0 && `fade=t=in:st=${fix(at)}:d=0.18:alpha=1`, k < scene.parts.length - 1 && `fade=t=out:st=${fix(at + len - 0.12)}:d=0.12:alpha=1`]
      .filter(Boolean)
      .join(",");
    fc.push(`[${k + 3}:v]format=rgba${fades ? `,${fades}` : ""}[c${k}]`, `[${last}][c${k}]overlay=0:0[w${k + 1}]`);
    last = `w${k + 1}`;
    at += len;
  });
  fc.push(`[${last}]format=yuv420p[v]`);
  ffmpeg([...inputs, "-filter_complex", fc.join(";"), "-map", "[v]", ...encodeOut(d, work(`scene${i}.mp4`))], `собрать сцену ${scene.src}`);
}

/* ---------- Сборка ---------- */

console.log(`Графика и подписи...`);
await renderGraphics();
const durs = SCENES.map(sceneDur);
const total = durs.reduce((a, b) => a + b, 0) - XFADE * (SCENES.length - 1);
if (total > 60) fail(`Ролик получился ${total.toFixed(1)} с — больше 60 с. Ускорьте части в SCENES`);

console.log(`Музыка...`);
synthMusic(total + 1, work("music.wav"));

for (const [i, scene] of SCENES.entries()) {
  console.log(`Сцена ${i + 1}/${SCENES.length}: ${scene.card ?? scene.src} (${durs[i].toFixed(1)} с)`);
  if (scene.card) renderCard(i, scene);
  else renderRoll(i, scene);
}

console.log(`Монтаж ${total.toFixed(1)} с...`);
const inputs = SCENES.flatMap((_, i) => ["-i", work(`scene${i}.mp4`)]);
inputs.push("-i", work("music.wav"));
const fc = [];
let prev = "0:v";
let offset = 0;
for (let i = 1; i < SCENES.length; i++) {
  offset += durs[i - 1] - XFADE;
  fc.push(`[${prev}][${i}:v]xfade=transition=fade:duration=${XFADE}:offset=${fix(offset)}[x${i}]`);
  prev = `x${i}`;
}
fc.push(`[${prev}]fade=t=out:st=${fix(total - 0.6)}:d=0.6,format=yuv420p[v]`);
fc.push(`[${SCENES.length}:a]atrim=0:${fix(total)},afade=t=in:d=1.0,afade=t=out:st=${fix(total - 2.5)}:d=2.5,volume=0.92[a]`);
fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
ffmpeg(
  [
    ...inputs, "-filter_complex", fc.join(";"), "-map", "[v]", "-map", "[a]",
    "-c:v", "libx264", "-preset", "slow", "-crf", "21", "-maxrate", "2500k", "-bufsize", "5000k",
    "-pix_fmt", "yuv420p", "-r", String(FPS), "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-t", fix(total), OUT_FILE,
  ],
  "смонтировать ролик",
);
if (process.env.PROMO_KEEP) console.log(`Промежуточные файлы: ${WORK}`);
else fs.rmSync(WORK, { recursive: true, force: true });
console.log(`OK  ${path.relative(FRONTEND, OUT_FILE)}  (${total.toFixed(1)} с, ${(fs.statSync(OUT_FILE).size / 1024 / 1024).toFixed(1)} МБ)`);
