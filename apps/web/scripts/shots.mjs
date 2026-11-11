// Screenshots of the map for the before and after record in docs/3d-redesign.
//   node scripts/shots.mjs --base http://localhost:4173 --prefix after
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const BASE = arg("base", "http://localhost:4173"), PREFIX = arg("prefix", "after"), SCALE = Number(arg("scale", "2"));
const out = resolve(dirname(fileURLToPath(import.meta.url)), "../../../docs/3d-redesign");
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const shots = [
  { name: "desktop-overview", viewport: { width: 1440, height: 900 }, url: "/map?tier=2" },
  { name: "desktop-lot", viewport: { width: 1440, height: 900 }, url: "/map?tier=2&lot=12" },
  { name: "phone-overview", viewport: { width: 390, height: 844 }, url: "/map?tier=1", phone: true },
  { name: "phone-lot", viewport: { width: 390, height: 844 }, url: "/map?tier=1&lot=12", phone: true },
];
for (const s of shots) {
  const ctx = await browser.newContext({ viewport: s.viewport, deviceScaleFactor: SCALE, hasTouch: !!s.phone, isMobile: !!s.phone });
  const page = await ctx.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("lotselector-hint-seen", "1"); } catch {} });
  await page.goto(BASE + s.url);
  await page.waitForSelector(".loading.done", { state: "attached", timeout: 180000 });
  await page.waitForTimeout(5000);
  await page.screenshot({ path: `${out}/${PREFIX}-${s.name}.png`, timeout: 180000 });
  console.log(s.name);
  await ctx.close();
}
await browser.close();
