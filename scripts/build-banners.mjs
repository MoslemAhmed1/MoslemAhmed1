// Draws the README banners, with the portfolio's drawing helpers and character.
// Usage: node scripts/build-banners.mjs [path to the moslem_portfolio folder]
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const portfolio = resolve(process.argv[2] ?? join(root, "../Portfolio"));
const require = createRequire(join(portfolio, "package.json"));
const sharp = require("sharp");
const ts = require("typescript");

/* ------------------------------------------------ Load the scenes */

const tmp = mkdtempSync(join(tmpdir(), "banners-"));
for (const name of ["world", "pixels", "scenes"]) {
  let src = readFileSync(join(portfolio, `src/game/${name}.ts`), "utf8");
  if (name === "scenes") src += "\nexport { dome, felucca, minaret, palm, pot, pyramid, skyline };";
  const js = ts.transpileModule(src, { compilerOptions: { module: "ESNext", target: "ES2022" } }).outputText;
  writeFileSync(join(tmp, `${name}.mjs`), js.replace(/from "\.\/(\w+)"/g, 'from "./$1.mjs"'));
}
const load = (n) => import(pathToFileURL(join(tmp, `${n}.mjs`)).href);
const [{ disc, glyph, rect, seeded, sky }, scenes] = [await load("pixels"), await load("scenes")];

/* ---------------------------------------- A canvas that only knows rectangles */

class Canvas {
  constructor(w, h) {
    Object.assign(this, { w, h, data: new Uint8ClampedArray(w * h * 4), fillStyle: "#000000", globalAlpha: 1, oy: 0, clipH: h });
  }
  fillRect(x, y, w, h) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(this.fillStyle.slice(i, i + 2), 16));
    const a = this.globalAlpha;
    for (let j = Math.max(0, y); j < Math.min(this.clipH, y + h); j++)
      for (let i = Math.max(0, x); i < Math.min(this.w, x + w); i++) {
        const p = ((j + this.oy) * this.w + i) * 4;
        const under = (this.data[p + 3] / 255) * (1 - a);
        const out = a + under;
        [r, g, b].forEach((v, k) => (this.data[p + k] = (v * a + this.data[p + k] * under) / out));
        this.data[p + 3] = out * 255;
      }
  }
  async uri() {
    const png = await sharp(Buffer.from(this.data.buffer), { raw: { width: this.w, height: this.h, channels: 4 } }).png({ palette: true, quality: 100, compressionLevel: 9, effort: 10 }).toBuffer();
    return `data:image/png;base64,${png.toString("base64")}`;
  }
}
const still = async (w, h, paint) => {
  const c = new Canvas(w, h);
  paint(c);
  return `<image width="${w}" height="${h}" href="${await c.uri()}"/>`;
};
/** Draws every frame under the previous one, then steps through them. */
const moving = async (w, h, seconds, fps, paint) => {
  const n = Math.round(seconds * fps);
  const c = new Canvas(w, h * n);
  c.clipH = h;
  for (let i = 0; i < n; i++) {
    c.oy = i * h;
    paint(c, i / fps);
  }
  return `<svg width="${w}" height="${h}" overflow="hidden"><style>@keyframes live{to{transform:translateY(-${h * n}px)}}.live{animation:live ${seconds}s steps(${n}) infinite}</style><image class="live" width="${w}" height="${h * n}" href="${await c.uri()}"/></svg>`;
};

/* ----------------------------------------------------- Character and text */

const CELL = { w: 400, h: 528, cols: 6 };
const sheet = join(portfolio, "public/assets/game/player.webp");
/** `frames` are cells of the character sheet, shown one after another. */
async function player(id, x, ground, frames, beat) {
  const used = [...new Set(frames)];
  const [w, h] = [200, 264];
  const cells = await Promise.all(used.map(async (f, i) => ({
    input: await sharp(sheet).extract({ left: (f % CELL.cols) * CELL.w, top: Math.floor(f / CELL.cols) * CELL.h, width: CELL.w, height: CELL.h }).resize(w, h).png().toBuffer(),
    left: i * w, top: 0,
  })));
  const strip = await sharp({ create: { width: w * used.length, height: h, channels: 4, background: "#0000" } }).composite(cells).webp({ quality: 88 }).toBuffer();
  const steps = frames.map((f, i) => `${((i / frames.length) * 100).toFixed(2)}%{transform:translateX(-${used.indexOf(f) * 50}px)}`).join("");
  return `<style>@keyframes ${id}{${steps}}.${id}{animation:${id} ${(frames.length * beat).toFixed(2)}s step-end infinite}</style><svg x="${x - 25}" y="${ground - 64}" width="50" height="66" overflow="hidden"><image class="${id}" style="image-rendering:auto" width="${50 * used.length}" height="66" href="data:image/webp;base64,${strip.toString("base64")}"/></svg>`;
}

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const text = (x, y, s, { size = 8, fill = "#3d405b", anchor = "start" } = {}) =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" text-anchor="${anchor}">${esc(s)}</text>`;
async function font() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,:+-&'/>";
  const css = await (await fetch(`https://fonts.googleapis.com/css2?family=Silkscreen&text=${encodeURIComponent(chars)}`, { headers: { "User-Agent": "Mozilla/5.0 Chrome/130.0" } })).text();
  const file = Buffer.from(await (await fetch(css.match(/url\(([^)]+)\)/)[1])).arrayBuffer());
  return `@font-face{font-family:Silkscreen;src:url(data:font/woff2;base64,${file.toString("base64")})}`;
}
const FONT = await font();

function save(name, w, h, label, body, scale = 3) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w * scale}" height="${h * scale}" role="img" aria-label="${esc(label)}"><style>${FONT}text{font-family:Silkscreen,monospace}image{image-rendering:pixelated}@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>${body}</svg>`;
  writeFileSync(join(root, "assets", name), svg);
  console.log(name, `${Math.round(svg.length / 1024)} KB`);
}

/* ------------------------------------------------- Hero: Cairo at night */

const W = 360;

{
  const g = 150, H = g + 14, horizon = g - 34;
  const boat = async (cls, y) => `<g class="${cls}">${await still(24, 24, (c) => { scenes.felucca(c, 11, 18); rect(c, 18, 14, 2, 2, "#ffd98a"); })}</g>`.replace("<image", `<image y="${horizon + y - 18}"`);
  const rnd = seeded(31);
  const stars = Array.from({ length: 26 }, () => `<path class="star" style="animation-delay:-${(rnd() * 4).toFixed(1)}s" fill="#fffaf0" d="M${Math.floor(rnd() * W)} ${Math.floor(rnd() * 70)}h1v1h-1z"/>`).join("");
  // Lights hang between two poles in a shallow curve.
  const [p0, p1] = [22, 196];
  const sag = (x) => g - 66 + Math.round(16 * (1 - ((x - (p0 + p1) / 2) / ((p1 - p0) / 2)) ** 2));
  const bulbs = Array.from({ length: 14 }, (_, i) => {
    const x = p0 + 9 + i * 12;
    const color = ["#ffd98a", "#e07a5f", "#7fd1c0"][i % 3];
    return `<g class="bulb" style="animation-delay:-${(i % 3) * 0.8}s"><path fill="${color}" opacity=".25" d="M${x - 2} ${sag(x)}h5v5h-5z"/><path fill="${color}" d="M${x} ${sag(x) + 1}h1v1h1v2h-3v-2h1z"/></g>`;
  }).join("");
  const back = (c) => {
    sky(c, W, horizon + 3, ["#0d1030", "#141a44", "#232a5e", "#3a3a78", "#5b4a86"]);
    const far = seeded(77);
    for (let i = 0; i < 60; i++) rect(c, far() * W, far() * 72, 1, 1, i % 3 ? "#6a70a8" : "#b9bde0");
    disc(c, 256, 30, 14, "#e9dfc0");
    disc(c, 255, 29, 12, "#fbf3d9");
    for (const [x, y, r] of [[250, 26, 2], [259, 33, 3], [257, 22, 1]]) disc(c, x, y, r, "#e4d8b4");
    scenes.pyramid(c, 40, horizon, 30, "#3b3a70", "#2a2a58");
    scenes.pyramid(c, 76, horizon, 20, "#3b3a70", "#2a2a58");
    scenes.skyline(c, W, horizon + 1, 7, 20, "#2f2f62", "#26264f", "#d9a860", 58);
    for (const [x, y, w, h, col] of [[300, 66, 5, 66, "#22224a"], [298, 72, 9, 7, "#1b1b3e"], [302, 82, 1, 10, "#1b1b3e"]]) rect(c, x, horizon - y, w, h, col);
    for (let y = horizon - 60; y < horizon; y += 4) rect(c, 300, y, 5, 1, (y / 4) % 3 < 1 ? "#7fd1c0" : "#3b3a70");
    rect(c, 298, horizon - 70, 9, 1, "#ffd98a");
    for (const x of [131, 173]) scenes.minaret(c, x, horizon, 40, "#22224a", "#3b3a70");
    rect(c, 136, horizon - 15, 33, 15, "#22224a");
    scenes.dome(c, 152, horizon - 15, 12, "#22224a", "#3b3a70");
    for (let x = 140; x <= 164; x += 6) rect(c, x, horizon - 10, 3, 6, "#8fd0b0");
    scenes.skyline(c, W, horizon + 4, 4, 14, "#1d1d42", "#15153a", "#ffc97e", 91);
    // The Nile, with the moon on it
    rect(c, 0, horizon + 3, W, 24, "#1c2352");
    const r = seeded(5);
    for (let i = 0; i < 300; i++) rect(c, r() * W, horizon + 4 + r() * 20, 3 + r() * 7, 1, r() > 0.5 ? "#2b3570" : "#151a42");
    for (let y = horizon + 4, i = 0; y < horizon + 24; y += 2, i++) rect(c, 248 + ((i * 5) % 7), y, 14 - (i % 3) * 3, 1, "#cfc7b4");
  };
  const front = (c) => {
    rect(c, 0, g - 14, W, 14, "#4b3556");
    for (let x = -6; x < W; x += 12) rect(c, x + 1, g - 8, 10, 8, "#3e2b4a");
    rect(c, 0, g - 14, W, 3, "#7a5876");
    rect(c, 0, g - 14, W, 1, "#a07a90");
    rect(c, 0, g, W, 14, "#2a1e38");
    for (let x = 0, i = 0; x < W; x += 20, i++) rect(c, x, g + 1, 19, 12, i % 2 ? "#4a3450" : "#543b58");
    rect(c, 0, g, W, 1, "#8a6680");
    for (const x of [p0, p1]) rect(c, x, g - 68, 2, 68, "#1f1630");
    for (let x = p0; x <= p1; x++) rect(c, x, sag(x), 1, 1, "#1f1630");
    scenes.pot(c, 44, g, "#4f7f68");
    scenes.palm(c, 338, g, 58);
    // Laptop on a crate
    rect(c, 246, g - 17, 30, 17, "#8a5f3d");
    for (const y of [17, 11, 5]) rect(c, 246, g - y, 30, 4, "#a8794f");
    rect(c, 246, g - 17, 30, 1, "#c1905f");
    rect(c, 251, g - 32, 21, 13, "#c9ced6");
    rect(c, 252, g - 31, 19, 11, "#23253a");
    rect(c, 249, g - 19, 25, 2, "#aeb4be");
    // Cat on the wall
    const k = "#e0955a";
    for (const [x, y, w, h] of [[92, 22, 9, 8], [98, 27, 7, 6], [98, 29, 2, 2], [103, 29, 2, 2], [91, 18, 11, 4]]) rect(c, x, g - y, w, h, k);
    rect(c, 100, g - 25, 1, 1, "#2a1e38");
    rect(c, 103, g - 25, 1, 1, "#2a1e38");
    for (const x of [93, 96]) rect(c, x, g - 22, 1, 4, "#b86f3e");
  };
  const code = [[0, 7, "#f2cc8f"], [2, 11, "#81b29a"], [2, 6, "#e07a5f"], [4, 9, "#9db7e0"]].map(([x, w, col], i) => `<path class="code" style="animation-delay:${i * 0.7}s" fill="${col}" d="M${253 + x} ${g - 30 + i * 2.5}h${w}v1h-${w}z"/>`).join("");
  save("hero.svg", W, H, "Cairo at night in pixel art. Moslem Ahmed, software and hardware engineer, waves from a rooftop with string lights, a laptop and a cat.", `
<style>@keyframes sail{from{transform:translateX(-24px)}to{transform:translateX(${W}px)}}@keyframes back{from{transform:translateX(${W}px)}to{transform:translateX(-24px)}}
@keyframes blink{50%{opacity:0}}@keyframes glow{50%{opacity:.35}}@keyframes shoot{0%,92%{transform:translate(0,0);opacity:0}93%{opacity:1}97%,100%{transform:translate(-70px,28px);opacity:0}}@keyframes type{0%{opacity:0}10%,100%{opacity:1}}@keyframes tail{50%{transform:translateY(1px)}}
.a{animation:sail 90s linear -22s infinite}.b{animation:back 130s linear -30s infinite}.star{animation:blink 4s step-end infinite}.bulb{animation:glow 2.4s ease-in-out infinite}.shoot{animation:shoot 11s linear infinite;opacity:0}.code{animation:type 5s step-end infinite}.tail{animation:tail 1.6s step-end infinite}</style>
` + (await still(W, H, back)) + stars +
    `<path class="shoot" fill="#fffaf0" d="M230 12h2v1h-2zM232 11h3v1h-3zM235 10h4v1h-4z"/>` +
    (await boat("b", 9)) + (await boat("a", 13)) + (await still(W, H, front)) + bulbs + code +
    `<path class="tail" fill="#e0955a" d="M89 ${g - 15}h2v6h-2zM87 ${g - 10}h2v2h-2z"/>` +
    text(15, 34, "MOSLEM AHMED", { size: 24, fill: "#0d1030" }) + text(14, 33, "MOSLEM AHMED", { size: 24, fill: "#faf3dd" }) +
    text(15, 48, "SOFTWARE + HARDWARE ENGINEER", { fill: "#ffd98a" }) +
    (await player("me", 224, g, [0, 1, 0, 1, 2, 0, 16, 17, 16, 17, 16, 17], 0.35)));
}

/* --------------------------------------------------- Software: an arcade */

{
  const g = 128, H = g + 16, LOOP = 8;
  const games = [["SCHEDULER", 42, "#d9775c", "#a8503f"], ["UNICONNECT", 117, "#5f8fb0", "#416a88"], ["ZETO", 192, "#8a6bb0", "#654b88"], ["PATHFINDER", 267, "#5f9f7c", "#43785b"]];
  const [SW, SH] = [48, 32];
  const screenOf = (x) => [x - SW / 2, g - 75];

  const room = (c) => {
    rect(c, 0, 0, W, g, "#1b1430");
    for (let x = 0; x < W; x += 24) rect(c, x, 0, 12, g, "#1f1838");
    rect(c, 0, 20, W, 1, "#e0529c");
    rect(c, 0, 23, W, 1, "#3fc6d6");
    for (let i = 0; i < 9; i++) { c.globalAlpha = 0.05; rect(c, 0, 21 - i, W, 2 + i * 2, "#e0529c"); }
    c.globalAlpha = 1;
    // Carpet
    rect(c, 0, g, W, 16, "#2a1c4a");
    const r = seeded(17);
    for (let i = 0; i < 90; i++) rect(c, r() * W, g + 2 + r() * 13, 1 + r() * 4, 1, ["#e0529c", "#3fc6d6", "#f2cc8f", "#4a3478"][Math.floor(r() * 4)]);
    rect(c, 0, g, W, 1, "#5a4290");
    for (const [, x, col, dark] of games) {
      const l = x - 33;
      c.globalAlpha = 0.35; rect(c, l - 2, g, 70, 3, "#0d0918"); c.globalAlpha = 1;
      rect(c, l, g - 98, 66, 98, dark);
      rect(c, l + 2, g - 98, 62, 98, col);
      rect(c, l + 2, g - 96, 62, 14, "#fff0c4");
      rect(c, l + 2, g - 97, 62, 1, "#ffffff");
      rect(c, l + 5, g - 79, 56, 40, "#0d0918");
      rect(c, l + 7, g - 77, 52, 36, "#2a2440");
      // Controls
      rect(c, l - 1, g - 37, 68, 9, "#2a2440");
      rect(c, l - 1, g - 37, 68, 1, "#6a5c98");
      rect(c, l + 13, g - 41, 1, 6, "#c9ced6");
      disc(c, l + 13, g - 42, 2, "#e0525c");
      for (const [i, b] of ["#f2cc8f", "#7fd1c0", "#e07a5f"].entries()) rect(c, l + 36 + i * 7, g - 34, 4, 2, b);
      // Coin door
      rect(c, l + 20, g - 22, 26, 17, dark);
      for (const dx of [25, 36]) { rect(c, l + dx, g - 18, 5, 8, "#1b1430"); rect(c, l + dx + 2, g - 16, 1, 4, "#ffd98a"); }
      rect(c, l + 2, g - 3, 62, 3, "#14102a");
    }
  };

  // A real breadth-first search for the last cabinet
  const [GW, GH] = [16, 10];
  const wall = new Set("3,0 3,1 3,2 3,3 3,5 3,6 3,7 6,9 6,8 6,7 6,6 6,4 6,3 6,2 9,0 9,1 9,2 9,3 9,4 9,6 9,7 12,9 12,8 12,7 12,5 12,4 12,3 12,2 13,5 14,5 7,4 8,4 1,5 2,5".split(" "));
  const start = "0,1", goal = "15,8";
  const dist = new Map([[start, 0]]), from = new Map();
  for (const q of dist.keys()) {
    const [x, y] = q.split(",").map(Number);
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const n = `${x + dx},${y + dy}`;
      if (x + dx < 0 || y + dy < 0 || x + dx >= GW || y + dy >= GH || wall.has(n) || dist.has(n)) continue;
      dist.set(n, dist.get(q) + 1);
      from.set(n, q);
    }
  }
  if (!dist.has(goal)) throw new Error("The maze has no way through");
  const route = [goal];
  while (route[0] !== start) route.unshift(from.get(route[0]));

  const demos = [
    (c, x, y, t) => {
      // Two processors, with the timeline sliding past
      rect(c, x, y, SW, SH, "#10142a");
      const cols = ["#7fd1c0", "#f2cc8f", "#e07a5f", "#9db7e0"];
      for (const [row, jobs] of [[4, [[0, 10, 0], [11, 6, 1], [18, 13, 2], [32, 7, 3], [40, 7, 1]]], [15, [[0, 6, 3], [7, 14, 1], [22, 8, 0], [31, 16, 2]]]])
        for (const [at, w, k] of jobs) for (const wrap of [0, SW]) {
          const a = Math.max(0, Math.round(at + wrap - (t * SW) / LOOP)), b = Math.min(SW, Math.round(at + w + wrap - (t * SW) / LOOP));
          if (b > a) rect(c, x + a, y + row, b - a, 8, cols[k]);
        }
      rect(c, x + 24, y + 2, 1, 23, "#ffffff");
      for (let i = 0; i < 12; i++) rect(c, x + 1 + i * 4, y + 28, 2, 1, "#4a5688");
    },
    (c, x, y, t) => {
      rect(c, x, y, SW, SH, "#e9eef4");
      rect(c, x, y, SW, 5, "#416a88");
      rect(c, x + 2, y + 2, 12, 1, "#ffffff");
      rect(c, x, y + 5, 11, SH - 5, "#c9d6e2");
      for (let i = 0; i < 4; i++) disc(c, x + 5, y + 10 + i * 6, 1, ["#e07a5f", "#5f9f7c", "#8a6bb0", "#e3b04b"][i]);
      const shown = Math.floor(t / 1.3);
      [[14, 18], [26, 20], [14, 24], [31, 15]].forEach(([dx, w], i) => i < shown && rect(c, x + dx, y + 8 + i * 6, w, 4, i % 2 ? "#5f8fb0" : "#ffffff"));
      if (shown < 4) for (let d = 0; d < 3; d++) rect(c, x + 15 + d * 3, y + 9 + shown * 6 + (Math.floor(t * 4) % 3 === d ? 0 : 1), 1, 1, "#526a78");
    },
    (c, x, y, t) => {
      // A planet orbits its star; the curve dips when it passes in front
      rect(c, x, y, SW, SH, "#0a0a1e");
      const r = seeded(9);
      for (let i = 0; i < 22; i++) rect(c, x + r() * (SW - 1), y + r() * 22, 1, 1, "#5a5a8a");
      const a = (t / 4) * Math.PI * 2, px = Math.round(x + 24 + Math.sin(a) * 17), py = Math.round(y + 11 + Math.cos(a) * 3), near = Math.cos(a) > 0;
      if (!near) disc(c, px, py, 1, "#5f8fb0");
      disc(c, x + 24, y + 11, 7, "#e3b04b");
      disc(c, x + 24, y + 11, 5, "#fff0c4");
      if (near) disc(c, px, py, 2, "#3f6f98");
      for (let i = 0; i < SW; i++) {
        const b = ((t / 4) % 1) * SW;
        const dip = Math.min(i, SW - i) < 4 ? 3 : 0;
        rect(c, x + i, y + 25 + dip, 1, 1, i <= b ? "#7fd1c0" : "#2a3a50");
      }
    },
    (c, x, y, t) => {
      rect(c, x, y, SW, SH, "#14102a");
      const k = Math.floor((t / 5) * dist.get(goal)), p = Math.floor(((t - 5) / 1.5) * route.length);
      const cell = (q, col) => { const [i, j] = q.split(",").map(Number); rect(c, x + i * 3, y + 1 + j * 3, 2, 2, col); };
      for (const [q, d] of dist) cell(q, d < k - 1 ? "#3f7f8c" : d <= k ? "#7fd1c0" : "#262044");
      for (const q of wall) cell(q, "#8a7ab8");
      route.slice(0, Math.max(0, p)).forEach((q) => cell(q, "#ffd98a"));
      cell(start, "#5fdf8c");
      cell(goal, "#ff6b6b");
    },
  ];
  save("software.svg", W, H, "Pixel-art arcade with four cabinets, playing the OS scheduler, UniConnect, Zeto and the pathfinding visualizer.",
    `<style>@keyframes neon{0%,100%{opacity:1}42%{opacity:1}43%{opacity:.4}45%{opacity:1}47%{opacity:.5}48%{opacity:1}}.neon{animation:neon 6s linear infinite}</style>` +
    (await still(W, H, room)) +
    (await moving(W, H, LOOP, 8, (c, t) => games.forEach(([, x], i) => demos[i](c, ...screenOf(x), t)))) +
    games.map(([name, x]) => text(x, g - 86, name, { anchor: "middle", fill: "#2a1c4a" })).join("") +
    `<g class="neon">${text(180, 15, "SOFTWARE ARCADE", { anchor: "middle", fill: "#ff8ac4" })}</g>` +
    (await player("me", 331, g, [14, 14, 14, 15, 14, 14, 16, 17, 16, 17], 0.45)));
}

/* ------------------------------------------------ Hardware: a blueprint */

{
  const H = 146, LOOP = 6;
  const [INK, SOFT, PAPER, HOT] = ["#dcecff", "#7fa8d8", "#1b4a86", "#ffd98a"];
  const frame = (c, x, y, w, h, col = INK) => { rect(c, x, y, w, 1, col); rect(c, x, y + h - 1, w, 1, col); rect(c, x, y, 1, h, col); rect(c, x + w - 1, y, 1, h, col); };
  const ring = (c, x, y, r, col = INK) => { disc(c, x, y, r, col); disc(c, x, y, r - 1, PAPER); };
  /** A dimension line with end marks. */
  const measure = (c, x, y, w) => { rect(c, x, y, w, 1, SOFT); rect(c, x, y - 2, 1, 5, SOFT); rect(c, x + w - 1, y - 2, 1, 5, SOFT); };
  const X = [42, 111, 180, 249, 318], top = 42, base = 98;
  const paper = (c) => {
    rect(c, 0, 0, W, H, PAPER);
    for (let x = 0; x < W; x += 6) rect(c, x, 0, 1, H, x % 30 ? "#1f5090" : "#28599b");
    for (let y = 0; y < H; y += 6) rect(c, 0, y, W, 1, y % 30 ? "#1f5090" : "#28599b");
    frame(c, 4, 4, W - 8, H - 8);
    frame(c, 6, 6, W - 12, H - 12, SOFT);
    rect(c, 6, 24, W - 12, 1, SOFT);
    for (const x of X) measure(c, x - 24, base + 7, 49);
    // Chip
    frame(c, X[0] - 21, top + 7, 42, 42);
    frame(c, X[0] - 18, top + 10, 36, 36, SOFT);
    for (let i = 0; i < 8; i++) for (const [dx, dy, w, h] of [[-18 + i * 5, 3, 2, 4], [-18 + i * 5, 49, 2, 4]]) rect(c, X[0] + dx, top + dy, w, h, INK);
    for (let i = 0; i < 8; i++) for (const dx of [-25, 21]) rect(c, X[0] + dx, top + 10 + i * 5, 4, 2, INK);
    // Processor: five stages in a row, with a forwarding path above
    for (let i = 0; i < 5; i++) { frame(c, X[1] - 27 + i * 11, top + 20, 9, 26); if (i < 4) rect(c, X[1] - 18 + i * 11, top + 32, 2, 1, INK); }
    rect(c, X[1] - 1, top + 11, 23, 1, SOFT); rect(c, X[1] - 1, top + 11, 1, 9, SOFT); rect(c, X[1] + 21, top + 11, 1, 9, SOFT);
    // Console
    frame(c, X[2] - 17, top, 34, 56);
    frame(c, X[2] - 13, top + 4, 26, 24);
    rect(c, X[2] - 11, top + 37, 9, 3, INK); rect(c, X[2] - 8, top + 34, 3, 9, INK);
    ring(c, X[2] + 5, top + 41, 2); ring(c, X[2] + 11, top + 36, 2);
    for (let i = 0; i < 3; i++) rect(c, X[2] + 3 + i * 4, top + 49, 2, 4, SOFT);
    // Car
    frame(c, X[3] - 24, top + 30, 46, 14);
    frame(c, X[3] - 16, top + 19, 26, 12);
    frame(c, X[3] - 11, top + 14, 10, 6, SOFT);
    for (const dx of [-14, 12]) ring(c, X[3] + dx, top + 47, 7);
    rect(c, X[3] + 22, top + 36, 4, 5, INK);
    // Arithmetic unit
    frame(c, X[4] - 24, top + 6, 48, 48);
    frame(c, X[4] - 20, top + 10, 40, 19);
    frame(c, X[4] - 6, top + 32, 12, 9, SOFT);
  };
  const DIGITS = ["1111110", "0110000", "1101101", "1111001", "0110011", "1011011", "1011111", "1110000", "1111111", "1111011"];
  const digit = (c, x, y, n) => [[1, 0, 5, 1], [6, 1, 1, 5], [6, 7, 1, 5], [1, 12, 5, 1], [0, 7, 1, 5], [0, 1, 1, 5], [1, 6, 5, 1]].forEach(([dx, dy, w, h], i) => rect(c, x + dx, y + dy, w, h, DIGITS[n][i] === "1" ? HOT : "#28599b"));
  const tri = (v, m) => Math.abs((v % (m * 2)) - m);
  const live = (c, t) => {
    const wave = ((t / 3) % 1) * 22;
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
      const d = Math.abs(i + j - wave);
      rect(c, X[0] - 16 + j * 4, top + 12 + i * 4, 3, 3, d < 1 ? "#fffaf0" : d < 2.5 ? HOT : "#3f73b4");
    }
    const step = Math.floor((t * 10) / LOOP);
    for (let i = 0; i < 5; i++) {
      const k = (((step - i) % 5) + 5) % 5;
      for (let r = 0; r <= k; r++) rect(c, X[1] - 25 + i * 11, top + 41 - r * 4, 5, 2, ["#7fd1c0", HOT, "#ff9d7a", "#c4b0f0", "#fffaf0"][k]);
    }
    const bx = tri((t * 44) / LOOP + 5, 22), by = tri((t * 72) / LOOP, 18);
    rect(c, X[2] - 11 + bx, top + 6 + by, 2, 2, HOT);
    rect(c, X[2] - 12, top + 6 + Math.min(14, by), 1, 6, INK);
    rect(c, X[2] + 11, top + 6 + Math.min(14, by), 1, 6, INK);
    const spin = Math.floor(t * 6) % 4;
    for (const dx of [-14, 12]) { const [ox, oy] = [[0, -4], [4, 0], [0, 4], [-4, 0]][spin]; rect(c, X[3] + dx, top + 47, 1, 1, INK); rect(c, X[3] + dx + ox, top + 47 + oy, 1, 1, HOT); }
    for (let i = 0; i < 9; i++) rect(c, X[3] - 26 + i * 6 - Math.floor(t * 12) % 6, base + 1, 3, 1, INK);
    if (Math.floor(t * 2) % 2) for (let i = 0; i < 3; i++) rect(c, X[3] + 24 + i, top + 43 + i * 4, 1, 2, "#ff9d7a");
    const n = 7 * (1 + Math.floor(t * 2));
    digit(c, X[4] - 10, top + 13, Math.floor(n / 10)); digit(c, X[4] + 3, top + 13, n % 10);
    for (let i = 0; i < 8; i++) { const on = (n >> (7 - i)) & 1; frame(c, X[4] - 20 + i * 5, top + 44, 4, 7, SOFT); rect(c, X[4] - 19 + i * 5, top + (on ? 45 : 48), 2, 2, on ? HOT : INK); }
  };
  save("hardware.svg", W, H, "Blueprint of five hardware projects: a systolic array chip, a pipelined processor, a handheld console, a lane-following car and an FPGA calculator.",
    (await still(W, H, paper)) + (await moving(W, H, LOOP, 12, live)) +
    text(12, 18, "HARDWARE BLUEPRINTS", { fill: INK }) + text(348, 18, "DRAWN BY M. AHMED", { fill: SOFT, anchor: "end" }) +
    ["CHIP", "CPU", "GAMEBOY", "LANE CAR", "FPGA ALU"].map((s, i) => text(X[i], base + 22, s, { fill: INK, anchor: "middle" })).join("") +
    ["8X8 ARRAY", "5 STAGES", "4 GAMES", "IR SENSORS", "+ - X /"].map((s, i) => text(X[i], base + 32, s, { fill: SOFT, anchor: "middle" })).join(""));
}

/* ------------------------------------------------------ Button and icons */

{
  const label = "PLAY MY PORTFOLIO >", w = 124;
  save("btn-portfolio.svg", w, 20, label, `<path fill="#3d405b" d="M0 0h${w}v20h-${w}z"/><path fill="#e07a5f" d="M1 1h${w - 2}v18h-${w - 2}z"/><path fill="#fff" opacity=".35" d="M1 1h${w - 2}v1h-${w - 2}z"/><path opacity=".15" d="M1 17h${w - 2}v2h-${w - 2}z"/>${text(w / 2, 13, label, { fill: "#fffaf0", anchor: "middle" })}`, 2);
}
const ICONS = {
  email: ["#e07a5f", ["############", "##........##", "#.#......#.#", "#..#....#..#", "#...#..#...#", "#....##....#", "#..........#", "############"]],
  linkedin: ["#5f9fd0", ["##........", "##........", "..........", "##.##.###.", "##.######.", "##.###..##", "##.##...##", "##.##...##", "##.##...##"]],
  cv: ["#f2cc8f", ["#######..", "#.....##.", "#.###.###", "#.......#", "#.#####.#", "#.......#", "#.#####.#", "#.......#", "#########"]],
  portfolio: ["#81b29a", ["..########..", ".#........#.", "#..#....#..#", "#.###..#.#.#", "#..#....#..#", "#...####...#", "#..#....#..#", ".##......##."]],
};
for (const [name, [color, rows]] of Object.entries(ICONS)) {
  const [w, h] = [60, 44];
  const x0 = Math.round(30 - rows[0].length), y0 = Math.round(17 - rows.length);
  const dots = rows.flatMap((r, y) => [...r].map((ch, x) => (ch === "#" ? `M${x0 + x * 2} ${y0 + y * 2}h2v2h-2z` : ""))).join("");
  save(`icon-${name}.svg`, w, h, name, `<path fill="#3d405b" d="M0 0h${w}v${h}h-${w}z"/><path fill="${color}" d="M1 1h${w - 2}v${h - 2}h-${w - 2}z"/><path fill="#fff" opacity=".35" d="M1 1h${w - 2}v1h-${w - 2}z"/><path opacity=".15" d="M1 ${h - 3}h${w - 2}v2h-${w - 2}z"/><path fill="#2a2c44" d="${dots}"/>${text(30, 38, name.toUpperCase(), { fill: "#2a2c44", anchor: "middle" })}`, 2);
}
