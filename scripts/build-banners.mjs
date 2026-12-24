// Renders the README banners from the portfolio's own scene code.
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

// The site never has to loop, a banner does. These swaps make each motion fit the loop exactly.
const SERVERS = 8, BOARD = 6, CORE = 6;
const PATCHES = {
  scenes: [],
  depths: [
    ["Math.floor(t * 1.2) % 5", `Math.floor(t * ${10 / SERVERS}) % 5`],
    ["Math.floor(t * 6) % (walk.length + 8)", `Math.floor(t * ${2 / SERVERS} * (walk.length + 8)) % (walk.length + 8)`],
    ["(t * 46 + i * 71) % (a + b + d + 90)", `(t * (a + b + d + 90) / ${BOARD / 2} + i * 71) % (a + b + d + 90)`],
    ["(t * 9) % 22", `(t * ${44 / BOARD}) % 22`],
    ["const step = Math.floor(t * 2);", `const step = Math.floor(t * ${10 / BOARD});`],
    ["[tri(t * 10, 11), tri(t * 7, 12)]", `[tri(t * ${66 / BOARD}, 11), tri(t * ${48 / BOARD}, 12)]`],
    ["Math.sin(t * 2.2)", `Math.sin(t * ${(4 * Math.PI) / CORE})`],
    ["(t * 90 + i * 37) % (run + 60)", `(t * (run + 60) * ${4 / CORE} + i * 37) % (run + 60)`],
    ["(t * 40 + i * 29) % (across + down + 50)", `(t * (across + down + 50) * ${2 / CORE} + i * 29) % (across + down + 50)`],
  ],
};
const tmp = mkdtempSync(join(tmpdir(), "banners-"));
for (const name of ["world", "pixels", "scenes", "depths"]) {
  let src = readFileSync(join(portfolio, `src/game/${name}.ts`), "utf8");
  for (const [from, to] of PATCHES[name] ?? []) {
    if (!src.includes(from)) throw new Error(`${name}.ts changed, no longer contains: ${from}`);
    src = src.replace(from, to);
  }
  if (name === "scenes") src += "\nexport { felucca, rooftopFront };";
  const js = ts.transpileModule(src, { compilerOptions: { module: "ESNext", target: "ES2022" } }).outputText;
  writeFileSync(join(tmp, `${name}.mjs`), js.replace(/from "\.\/(\w+)"/g, 'from "./$1.mjs"'));
}
const load = (n) => import(pathToFileURL(join(tmp, `${n}.mjs`)).href);
const [world, scenes, depths] = [await load("world"), await load("scenes"), await load("depths")];
const { SLAB } = world;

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
const panel = (x, y, w, h) => `<path fill="#3d405b" d="M${x} ${y}h${w}v${h}h-${w}z"/><path fill="#faf3dd" d="M${x + 1} ${y + 1}h${w - 2}v${h - 2}h-${w - 2}z"/>`;
/** A sign centred on x. Silkscreen letters are about 5.6 wide at size 8. */
const sign = (x, y, s) => {
  const w = Math.round(s.length * 5.6 + 8);
  return panel(Math.round(x - w / 2), y, w, 12) + text(x, y + 9, s, { anchor: "middle" });
};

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

/* ------------------------------------------------------------- Banners */

const W = 360;
const AWAY = { span: [-60, -40], height: 0 };
/** A floor without holes or ladders, with its objects at the given places. */
const floorOf = (items) => ({ spawn: 0, end: 0, obstacle: AWAY, spots: Object.fromEntries(items.map(([id, x, w, h]) => [id, { x, w, h, up: 0 }])) });

{
  const H = 184, g = H - SLAB, horizon = g - 34, view = g + 16;
  const roof = world.floorsFor(W)[0];
  const boat = async (cls, y) => `<g class="${cls}">${await still(24, 24, (c) => scenes.felucca(c, 11, 18))}</g>`.replace("<image", `<image y="${horizon + y - 18}"`);
  const bird = (dx, dy) => [0, 1].map((flap) => `<path class="flap${flap}" fill="#4b3358" d="M${dx} ${dy - flap}h2v1h-2zM${dx + 2} ${dy}h1v1h-1zM${dx + 3} ${dy - flap}h2v1h-2z"/>`).join("");
  let seed = 31;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars = Array.from({ length: 16 }, () => `<path class="star" style="animation-delay:-${(rnd() * 4).toFixed(1)}s" fill="#fffaf0" d="M${Math.floor(rnd() * W)} ${Math.floor(rnd() * 34)}h1v1h-1z"/>`).join("");
  save("hero.svg", W, view, "Pixel-art Cairo rooftop at sunset. Moslem Ahmed, software and hardware engineer, waves while boats drift along the Nile.", `
<style>@keyframes sail{from{transform:translateX(-24px)}to{transform:translateX(${W}px)}}@keyframes back{from{transform:translateX(${W}px)}to{transform:translateX(-24px)}}
@keyframes blink{50%{opacity:0}}.a{animation:sail 90s linear -38s infinite}.b{animation:back 130s linear -30s infinite}.birds{animation:sail 34s linear -14s infinite}
.star{animation:blink 4s step-end infinite}.flap0{animation:blink .5s step-end infinite}.flap1{animation:blink .5s step-end -.25s infinite}</style>
<path fill="#5b3a5c" d="M0 ${horizon}h${W}v3h-${W}z"/>${await still(W, H, (c) => scenes.drawRooftop(c, W, H, roof))}${stars}<g class="birds">${bird(0, horizon - 58)}${bird(11, horizon - 53)}</g>
${await boat("b", 9)}${await boat("a", 13)}${await still(W, H, (c) => scenes.rooftopFront(c, W, g, roof))}
${panel(10, 10, 175, 42)}${text(18, 28, "MOSLEM AHMED", { size: 16 })}${text(18, 43, "SOFTWARE + HARDWARE ENGINEER")}
${await player("me", 220, g, [0, 1, 0, 1, 2, 0, 16, 17, 16, 17, 16, 17], 0.35)}`);
}

{
  const H = 150, g = H - SLAB, view = g + 24;
  const items = [["os-scheduler", 46, 50, 58], ["uniconnect", 122, 50, 58], ["zeto", 198, 50, 58], ["pathfinding", 274, 50, 58]];
  const floor = floorOf(items);
  const names = ["OS SCHEDULER", "UNICONNECT", "ZETO", "PATHFINDER"];
  save("software.svg", W, view, "Pixel-art server room. Four racks run the OS scheduler, UniConnect, Zeto and the pathfinding visualizer.",
    (await still(W, H, (c) => depths.drawServers(c, W, H, floor))) + (await moving(W, H, SERVERS, 8, (c, t) => depths.liveServers(c, W, H, floor, t))) +
    items.map(([, x], i) => sign(x, g + 8, names[i])).join("") + (await player("me", 332, g, [14, 14, 14, 14, 14, 15], 0.6)));
}

{
  const H = 150, g = H - SLAB, view = g + 24;
  const items = [["convolution-accelerator", 38, 42, 40], ["pipelined-processor", 109, 42, 40], ["gameboy", 180, 26, 42], ["lane-follower", 251, 42, 24], ["fpga-alu", 322, 42, 38]];
  const floor = floorOf(items);
  const names = ["CHIP", "CPU", "GAMEBOY", "LANE CAR", "FPGA ALU"];
  save("hardware.svg", W, view, "Pixel-art circuit board carrying a systolic array chip, a pipelined processor, a handheld console, a lane-following car and an FPGA calculator. Moslem runs across it.",
    `<style>@keyframes dash{0%{transform:translateX(-30px)}45%,100%{transform:translateX(${W + 30}px)}}.dash{animation:dash 12s linear infinite;transform:translateX(-30px)}</style>` +
    (await still(W, H, (c) => depths.drawBoard(c, W, H, floor))) + (await moving(W, H, BOARD, 12, (c, t) => depths.liveBoard(c, W, H, floor, t))) +
    items.map(([, x], i) => sign(x, g + 8, names[i])).join("") + `<g class="dash">${await player("me", 0, g, [3, 4, 5, 6, 7, 8], 0.11)}</g>`);
}

{
  const H = 160, g = H - SLAB, view = g + 12;
  const floor = floorOf([["email", 60, 26, 38], ["linkedin", 122, 26, 38], ["github", 184, 26, 38], ["cv", 246, 26, 38]]);
  save("contact.svg", W, view, "Pixel-art chip core, glowing and sending signals to four terminals, with Moslem cheering beside it.",
    (await still(W, H, (c) => depths.drawCore(c, W, H, floor))) + (await moving(W, H, CORE, 12, (c, t) => depths.liveCore(c, W, H, floor, t))) +
    panel(212, 14, 138, 28) + text(220, 26, "YOU REACHED THE CORE") + text(220, 36, "COME SAY HI") +
    (await player("me", 312, g, [18, 19], 0.4)));
}

/* ------------------------------------------------------------- Buttons */

for (const [name, label, fill, ink] of [["portfolio", "PLAY MY PORTFOLIO >", "#e07a5f", "#fffaf0"], ["linkedin", "LINKEDIN", "#f2cc8f", "#3d405b"], ["email", "EMAIL", "#f2cc8f", "#3d405b"], ["cv", "VIEW CV", "#f2cc8f", "#3d405b"]]) {
  const w = Math.round(label.length * 6.4 + 18);
  save(`btn-${name}.svg`, w, 20, label, `<path fill="#3d405b" d="M0 0h${w}v20h-${w}z"/><path fill="${fill}" d="M1 1h${w - 2}v18h-${w - 2}z"/><path fill="#fff" opacity=".35" d="M1 1h${w - 2}v1h-${w - 2}z"/><path opacity=".15" d="M1 17h${w - 2}v2h-${w - 2}z"/>${text(w / 2, 13, label, { fill: ink, anchor: "middle" })}`, 2);
}
