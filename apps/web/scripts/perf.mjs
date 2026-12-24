// Measures the 3D map: load time, frame rate while orbiting, draw calls, triangles, download size.
// Usage: build and serve the demo first, then run this.
//   VITE_DEMO=true npm run build && npx vite preview --port 4173 &
//   node scripts/perf.mjs --base http://localhost:4173 --label after --out ../../docs/3d-redesign/perf-after.json
// --tier and --detail pin what the map would choose itself (0, 1 or 2). --only "phone,28 lots" measures one row, so rows can run side by side.
// Needs Playwright with Chromium (npm i -D playwright, or a global install on NODE_PATH).
// Headless Chromium draws with SwiftShader (software), so frame rates are far lower than on a real GPU.
// Compare runs with each other, not with a phone.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stressSeed } from "./stress-seed.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const here = dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const BASE = arg("base", "http://localhost:4173"), LABEL = arg("label", "run"), OUT = arg("out", ""), TIER = arg("tier", ""), DETAIL = arg("detail", ""), ONLY = arg("only", "");
const seed = JSON.parse(readFileSync(resolve(here, "../public/demo/seed.json"), "utf8"));

const PROFILES = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, throttle: 1, touch: false },
  { name: "phone", viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, throttle: 4, touch: true },
];
const DATASETS = [{ name: "28 lots", lots: 0 }, { name: "250 lots", lots: 250 }];

const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const rows = [];
for (const profile of PROFILES) {
  for (const data of DATASETS) {
    if (ONLY && ONLY !== `${profile.name},${data.name}`) continue;
    const ctx = await browser.newContext({ viewport: profile.viewport, deviceScaleFactor: profile.deviceScaleFactor, hasTouch: profile.touch, isMobile: profile.touch });
    const page = await ctx.newPage();
    if (data.lots) await page.route("**/demo/seed.json", (r) => r.fulfill({ json: stressSeed(seed, data.lots) }));
    const cdp = await ctx.newCDPSession(page);
    if (profile.throttle > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.throttle });
    const sizes = { js: 0, jsGzip: 0, assets: 0, three: false };
    page.on("response", async (res) => {
      const url = res.url();
      if (!url.startsWith(BASE)) return;
      try {
        const body = await res.body();
        if (/\.js(\?|$)/.test(url)) { sizes.js += body.length; sizes.jsGzip += gzipSync(body).length; }
        else if (/\.(glb|json|wasm|png|webp|svg|woff2?)(\?|$)/.test(url)) sizes.assets += body.length;
      } catch { /* redirected or aborted */ }
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const t0 = Date.now();
    await page.goto(`${BASE}/map?probe=1${TIER ? `&tier=${TIER}` : ""}${DETAIL ? `&detail=${DETAIL}` : ""}`);
    await page.waitForSelector(".loading.done", { timeout: 180000 });
    const interactiveMs = Date.now() - t0;
    await page.waitForFunction(() => window.__lotScene && window.__lotScene.frames > 3, null, { timeout: 60000 });
    const firstFrameMs = await page.evaluate(() => Math.round(window.__lotScene.firstFrameAt));
    await page.waitForTimeout(1500);

    // orbit for 5 seconds with a slow drag, counting drawn frames
    const { width, height } = profile.viewport;
    const cx = width * 0.5, cy = height * 0.6;
    await page.evaluate(() => { window.__lotScene.resetPeak(); window.__f0 = window.__lotScene.frames; window.__long = 0;
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long += e.duration; }).observe({ entryTypes: ["longtask"] }); });
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    const start = Date.now();
    let i = 0;
    while (Date.now() - start < 5000) {
      i++;
      await page.mouse.move(cx + Math.sin(i / 25) * width * 0.25, cy + Math.cos(i / 40) * 20);
    }
    const elapsed = (Date.now() - start) / 1000;
    await page.mouse.up();
    const r = await page.evaluate(() => ({ frames: window.__lotScene.frames - window.__f0, peak: window.__lotScene.peakCalls, last: window.__lotScene.last, mem: window.__lotScene.memory(), canvases: window.__lotScene.contexts(), long: Math.round(window.__long) }));
    rows.push({
      profile: profile.name, data: data.name, interactiveMs, firstFrameMs, fps: +(r.frames / elapsed).toFixed(1),
      drawCalls: r.peak, triangles: r.last.triangles, textures: r.mem.textures, geometries: r.mem.geometries, programs: r.mem.programs,
      jsKb: Math.round(sizes.js / 1024), jsGzipKb: Math.round(sizes.jsGzip / 1024), assetsKb: Math.round(sizes.assets / 1024), errors: errors.length,
    });
    console.log(rows[rows.length - 1]);
    await ctx.close();
  }
}
await browser.close();

const head = ["profile", "data", "interactiveMs", "firstFrameMs", "fps", "drawCalls", "triangles", "textures", "geometries", "programs", "jsKb", "jsGzipKb", "assetsKb"];
const md = [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${head.map((h) => r[h]).join(" | ")} |`)].join("\n");
console.log(`\n${LABEL}\n${md}`);
if (OUT) { mkdirSync(dirname(resolve(OUT)), { recursive: true }); writeFileSync(resolve(OUT), JSON.stringify({ label: LABEL, date: new Date().toISOString(), rows }, null, 2)); }
