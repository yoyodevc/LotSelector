// End-to-end check of the 3D map against the built demo.
//   VITE_DEMO=true npm run build && node apps/web/scripts/serve-dist.mjs 4173 &
//   node apps/web/scripts/e2e.mjs [--base http://localhost:4173]
// Needs Playwright with Chromium. Exits non-zero if any check fails.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stressSeed } from "./stress-seed.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const here = dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const BASE = arg("base", "http://localhost:4173");
const seed = JSON.parse(readFileSync(resolve(here, "../public/demo/seed.json"), "utf8"));
const lotById = (id) => seed.lots.find((l) => l.id === id);
const centre = (l) => [l.polygon.reduce((s, p) => s + p[0], 0) / l.polygon.length, l.elevation + 0.4, l.polygon.reduce((s, p) => s + p[1], 0) / l.polygon.length];

const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
let failed = 0;
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok }); if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`); };

async function open(path, { phone = false, viewport, setup } = {}) {
  const ctx = await browser.newContext({ viewport: viewport ?? (phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }), hasTouch: phone, isMobile: phone, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|GL Driver|House model/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript(() => { try { localStorage.setItem("lotselector-hint-seen", "1"); } catch {} });
  if (setup) await setup(page);
  await page.goto(BASE + path);
  await page.waitForSelector(".loading.done", { state: "attached", timeout: 120000 });
  await settle(page);
  return { ctx, page, errors };
}
/** Wait until the map has stopped drawing (it renders on demand). */
async function settle(page, quiet = 700) {
  let last = -1, since = Date.now();
  const start = Date.now();
  while (Date.now() - start < 30000) {
    const f = await page.evaluate(() => window.__lotScene?.frames ?? -1);
    if (f !== last) { last = f; since = Date.now(); }
    else if (Date.now() - since > quiet) return;
    await page.waitForTimeout(120);
  }
}
const selected = (page) => new URL(page.url()).searchParams.get("lot");
/** Screen position of a lot's centre, or null if a panel covers it. */
async function lotPoint(page, id) {
  const [x, y, z] = centre(lotById(id));
  return page.evaluate(([x, y, z]) => {
    const p = window.__lotScene.project(x, y, z);
    const el = document.elementFromPoint(p.x, p.y);
    return el && el.tagName === "CANVAS" ? p : null;
  }, [x, y, z]);
}
/** First lot from the list whose centre is not under a panel. */
async function freeLot(page, ids) {
  for (const id of ids) { const p = await lotPoint(page, id); if (p) return { id, p }; }
  throw new Error("no lot is free of panels");
}
const cameraOk = async (page) => {
  const c = await page.evaluate(() => window.__lotScene.camera());
  const xs = seed.lots.flatMap((l) => l.polygon.map((p) => p[0])), zs = seed.lots.flatMap((l) => l.polygon.map((p) => p[1]));
  const m = 120;
  return c.position[1] > 1 && c.target[0] > Math.min(...xs) - m && c.target[0] < Math.max(...xs) + m && c.target[2] > Math.min(...zs) - m && c.target[2] < Math.max(...zs) + m;
};

// ---------- desktop ----------
{
  const { ctx, page, errors } = await open("/map?probe=1");
  check("map loads with one canvas", (await page.locator("canvas").count()) === 1);
  check("loaded map shows the status legend", await page.locator(".legend").isVisible());

  const a = await freeLot(page, [12, 11, 10, 9, 20, 21]);
  await page.mouse.click(a.p.x, a.p.y);
  await page.waitForFunction((id) => new URL(location.href).searchParams.get("lot") === String(id), a.id, { timeout: 8000 }).catch(() => {});
  check("click selects the lot under the pointer", selected(page) === String(a.id), `wanted ${a.id}, got ${selected(page)}`);
  await page.waitForSelector(".drawer h2");
  check("drawer shows the selected lot", (await page.locator(".drawer h2").innerText()).includes(lotById(a.id).lotNumber));
  await settle(page);

  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  check("Escape clears the selection", selected(page) === null);

  const b = await freeLot(page, [10, 11, 9, 20]);
  await page.mouse.click(b.p.x, b.p.y);
  await page.waitForTimeout(600);
  await settle(page);
  check("second lot selects", selected(page) === String(b.id));
  // empty ground: a corner of the land, away from every lot
  await page.mouse.click(760, 800);
  await page.waitForTimeout(500);
  check("clicking empty space clears the selection", selected(page) === null, `lot=${selected(page)}`);

  // a drag across lots must not select
  await page.evaluate(() => window.__lotScene.resetPeak());
  await page.mouse.move(700, 500); await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(700 + i * 12, 500 + i * 2);
  await page.mouse.up();
  await page.waitForTimeout(400);
  check("dragging does not select a lot", selected(page) === null);
  await settle(page);
  check("camera stays above ground and near the site after a drag", await cameraOk(page));

  // filters and search
  await page.locator(".statuslist label", { hasText: "available" }).click();
  check("status filter updates the count", /13 of 28/.test(await page.locator(".find-foot").innerText()));
  await page.locator(".find-foot button").click();
  await page.fill("#lot-search", "B-07");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  check("search by lot number selects it", selected(page) === String(seed.lots.find((l) => l.lotNumber === "B-07").id));
  await page.fill("#lot-search", "");
  await settle(page);

  // presets
  for (const name of ["Plan view", "Street view", "Lot view", "Overview, reset view"]) {
    const before = await page.evaluate(() => window.__lotScene.camera().position.join());
    await page.getByRole("button", { name }).click();
    await page.waitForTimeout(500);
    await settle(page);
    const after = await page.evaluate(() => window.__lotScene.camera().position.join());
    check(`preset "${name}" moves the camera and keeps it in bounds`, before !== after && (await cameraOk(page)));
  }

  // house on the lot and the model viewer
  await page.fill("#lot-search", "A-12");
  await page.keyboard.press("Enter");
  await page.fill("#lot-search", "");
  await page.waitForSelector(".models li");
  await settle(page);
  check("an open lot gets a house by default or reports none", (await page.locator(".models li.active, .drawer .muted").count()) > 0);
  await page.locator(".models button", { hasText: "3D" }).first().click();
  await page.waitForFunction(() => document.documentElement.classList.contains("showroom"), null, { timeout: 15000 }).catch(() => {});
  check("model viewer opens", await page.evaluate(() => document.documentElement.classList.contains("showroom")));
  check("model viewer reuses the map canvas (one WebGL context)", (await page.locator("canvas").count()) === 1);
  const camSite = await page.evaluate(() => window.__lotScene.camera().position.join());
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  check("model viewer closes and keeps the lot selected", !(await page.evaluate(() => document.documentElement.classList.contains("showroom"))) && selected(page) !== null);
  await settle(page);

  // drawer actions still there
  check("drawer actions are present", (await page.locator(".drawer .actions button").count()) >= 1 && (await page.locator(".drawer details.est").count()) === 1);
  const place = page.locator(".models button", { hasText: /Place on lot|On this lot/ }).first();
  const pressed = await place.getAttribute("aria-pressed");
  await place.click();
  await page.waitForTimeout(300);
  check("house can be swapped from the drawer", (await place.getAttribute("aria-pressed")) !== pressed);

  // keyboard
  await page.keyboard.press("Escape");
  await page.locator(".canvas-wrap").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.waitForTimeout(200);
  check("Tab moves a visible focus between lots", /Press Enter to select/.test(await page.locator("[aria-live=polite].sr-only").innerText()));
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  check("Enter selects the focused lot", selected(page) === String(seed.lots[1].id), `lot=${selected(page)}`);
  await page.locator(".canvas-wrap").focus();
  const k0 = await page.evaluate(() => window.__lotScene.camera().position.join());
  await page.keyboard.press("ArrowLeft"); await page.keyboard.press("+");
  await page.waitForTimeout(400); await settle(page);
  check("arrow keys and + move the camera", k0 !== (await page.evaluate(() => window.__lotScene.camera().position.join())) && (await cameraOk(page)));

  // list mode
  await page.getByRole("button", { name: "List" }).click();
  check("list mode shows the table", (await page.locator(".listview tbody tr").count()) === seed.lots.length);
  await page.locator(".listview tbody tr").nth(3).click();
  await page.waitForTimeout(300);
  check("list row selects a lot", selected(page) !== null);
  await page.getByRole("button", { name: "Map" }).click();

  // WebGL context loss
  await page.evaluate(() => { const gl = document.querySelector("canvas").getContext("webgl2"); window.__lose = gl.getExtension("WEBGL_lose_context"); window.__lose.loseContext(); });
  await page.waitForTimeout(500);
  const noticed = await page.locator(".notice").count();
  await page.evaluate(() => window.__lose.restoreContext());
  await page.waitForTimeout(1500);
  check("context loss shows a notice and recovers", noticed === 1 && (await page.locator(".notice").count()) === 0 && (await page.evaluate(() => window.__lotScene != null)));
  check("no console errors on desktop", errors.length === 0, errors.slice(0, 3).join(" | "));
  await ctx.close();
}

// ---------- deep link ----------
{
  const { ctx, page, errors } = await open("/map?probe=1&lot=12");
  check("?lot= deep link selects on first load", (await page.locator(".drawer h2").innerText()).includes(lotById(12).lotNumber) && selected(page) === "12");
  check("no console errors on deep link", errors.length === 0, errors.slice(0, 3).join(" | "));
  await ctx.close();
}

// ---------- phone, with rotation ----------
{
  const { ctx, page, errors } = await open("/map?probe=1", { phone: true });
  const a = await freeLot(page, [12, 11, 10, 9, 20, 21, 5]);
  await page.touchscreen.tap(a.p.x, a.p.y);
  await page.waitForTimeout(700);
  check("tap selects the lot on a phone", selected(page) === String(a.id), `wanted ${a.id}, got ${selected(page)}`);
  check("sheet opens as a peek", await page.locator(".drawer.peek").isVisible() && (await page.locator(".drawer").boundingBox()).height < 220);
  check("view buttons stay visible above the peeked sheet", await page.locator(".viewctl").isVisible());
  await page.locator(".sheet-grip").tap();
  await page.waitForTimeout(500);
  check("sheet opens fully from the grip", (await page.locator(".drawer").boundingBox()).height > 400);
  await page.locator(".drawer .close").tap();
  await page.waitForTimeout(300);
  await settle(page);

  // rotate to landscape, then tap a known lot
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(800);
  await page.getByRole("button", { name: "Overview, reset view" }).tap();
  await page.waitForTimeout(500);
  await settle(page);
  const size = await page.evaluate(() => { const c = document.querySelector("canvas"); return [c.clientWidth, c.clientHeight]; });
  check("canvas follows the rotation", size[0] === 844 && size[1] === 390, size.join("x"));
  const b = await freeLot(page, [20, 21, 12, 11, 10, 9, 5, 3]);
  await page.touchscreen.tap(b.p.x, b.p.y);
  await page.waitForTimeout(700);
  check("tap lands on the right lot after rotating", selected(page) === String(b.id), `wanted ${b.id}, got ${selected(page)}`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(800);
  await page.locator(".drawer .close").tap();
  await page.getByRole("button", { name: "Overview, reset view" }).tap();
  await page.waitForTimeout(500);
  await settle(page);
  const c = await freeLot(page, [3, 5, 9, 10, 11, 12, 20]);
  await page.touchscreen.tap(c.p.x, c.p.y);
  await page.waitForTimeout(700);
  check("tap lands on the right lot after rotating back", selected(page) === String(c.id), `wanted ${c.id}, got ${selected(page)}`);
  check("no console errors on phone", errors.length === 0, errors.slice(0, 3).join(" | "));
  await ctx.close();
}

// ---------- bad model files ----------
{
  const { ctx, page, errors } = await open("/map?probe=1", { setup: async (page) => {
    await page.route("**/uploads/models/cottage.glb", (r) => r.fulfill({ status: 200, contentType: "model/gltf-binary", body: Buffer.from("this is not a model") }));
    await page.route("**/uploads/models/villa.glb", (r) => r.fulfill({ status: 500, body: "boom" }));
  } });
  check("a broken and a missing GLB do not crash the map", (await page.locator("canvas").count()) === 1 && (await page.locator(".boundary").count()) === 0 && errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ---------- 250 lots ----------
{
  const { ctx, page, errors } = await open("/map?probe=1", { setup: (page) => page.route("**/demo/seed.json", (r) => r.fulfill({ json: stressSeed(seed, 250) })) });
  const info = await page.evaluate(() => window.__lotScene.last);
  check("250 lots draw in under 60 calls for the whole scene", info.calls > 0 && info.calls < 60, `${info.calls} calls`);
  check("no console errors at 250 lots", errors.length === 0, errors.slice(0, 3).join(" | "));
  await ctx.close();
}

// ---------- landing page stays light ----------
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const urls = [];
  page.on("request", (r) => urls.push(r.url()));
  await page.goto(BASE + "/");
  await page.waitForLoadState("networkidle");
  check("landing page does not download three.js", !urls.some((u) => /three|r3f|Viewer|Effects/.test(u)), urls.filter((u) => /three|r3f|Viewer/.test(u)).join(","));
  await ctx.close();
}

await browser.close();
console.log(`\n${results.length - failed} of ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
