// Builds the static demo data (no database): apps/web/public/demo/seed.json plus the placeholder
// house models in apps/web/public/uploads. Re-run with `npm run export-static -w apps/api`.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeHouseGlb, makeThumbSvg } from "../src/placeholders.js";
import { designSubdivision, shoelace } from "../src/layout.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const pub = path.resolve(here, "../../web/public");
fs.mkdirSync(path.join(pub, "uploads/models"), { recursive: true });
fs.mkdirSync(path.join(pub, "uploads/thumbs"), { recursive: true });
fs.mkdirSync(path.join(pub, "demo"), { recursive: true });

const defs = [
  { kind: "cottage" as const, name: "Cottage", area: 64, bed: 2, bath: 1, desc: "Single-storey starter home with a front porch and a chimney.", pal: { wall: "#efe6d2", wall2: "#d9c9a8", roof: "#8e4b3a", trim: "#fbfaf6", door: "#5b3a29" } },
  { kind: "family" as const, name: "Family Two-Storey", area: 162, bed: 3, bath: 2, desc: "Two storeys with an attached single garage and three bedrooms upstairs.", pal: { wall: "#e9ecee", wall2: "#c9d2d6", roof: "#3d4652", trim: "#ffffff", door: "#2f4a5c" } },
  { kind: "villa" as const, name: "Grand Villa", area: 228, bed: 4, bath: 3, desc: "L-shaped two-storey villa with a flat-roofed living wing and a covered entrance.", pal: { wall: "#f4f3ef", wall2: "#cfc6b5", roof: "#455c4f", trim: "#ffffff", door: "#6b4a33" } },
];
const models = defs.map((d, i) => {
  fs.writeFileSync(path.join(pub, "uploads/models", `${d.kind}.glb`), makeHouseGlb(d.kind, d.pal));
  fs.writeFileSync(path.join(pub, "uploads/thumbs", `${d.kind}.svg`), makeThumbSvg(d.kind, d.name, d.pal));
  return { id: i + 1, name: d.name, description: d.desc, floorAreaSqm: d.area, bedrooms: d.bed, bathrooms: d.bath, glbUrl: `/uploads/models/${d.kind}.glb`, thumbnailUrl: `/uploads/thumbs/${d.kind}.svg` };
});

const plan = designSubdivision();
const footprints = [[8.5, 10.2], [13.5, 10.5], [11.5, 15.5]];
const blocks: any[] = [];
const lots: any[] = [];
let idx = 0, lotId = 0, blockId = 0;
for (const [blockName, defsInBlock] of plan.lots) {
  const block = { id: ++blockId, projectId: 1, name: blockName };
  blocks.push(block);
  let n = 1;
  for (const l of defsInBlock) {
    idx++;
    const a = +shoelace(l.polygon).toFixed(1);
    const e = l.polygon.map((p, i) => { const q = l.polygon[(i + 1) % 4]; return Math.hypot(q[0] - p[0], q[1] - p[1]); });
    const width = Math.min(e[0], e[2]) - 2.4, depth = Math.min(e[1], e[3]) - 5;
    const status = idx % 7 === 0 ? "sold" : idx % 4 === 0 ? "reserved" : idx % 9 === 0 ? "sold" : "available";
    const premium = 1 + (l.kind === "bulb" ? 0.06 : l.kind === "court" ? 0.03 : 0) + (l.notes?.includes("Park") ? 0.05 : 0) + (l.notes?.includes("Corner") ? 0.04 : 0);
    const price = Math.round((a * 18000 * premium) / 10000) * 10000;
    const modelIds = models.filter((_, i) => footprints[i][0] <= width && footprints[i][1] <= depth).map((m) => m.id);
    lots.push({ id: ++lotId, blockId: block.id, lotNumber: `${blockName.slice(-1)}-${String(n).padStart(2, "0")}`, areaSqm: a, price, status, polygon: l.polygon, elevation: 0, notes: l.notes, modelIds });
    n++;
  }
}
const now = new Date().toISOString();
const inquiries = lots.filter((l) => l.status === "available").slice(0, 3).map((lot, i) => {
  const [name, email, type] = [["Maria Santos", "maria@example.com", "reservation"], ["Juan Dela Cruz", "juan@example.com", "inquiry"], ["Ana Reyes", "ana@example.com", "inquiry"]][i];
  return { id: i + 1, lotId: lot.id, type, name, email, phone: "0917 000 000" + i, message: type === "reservation" ? "Demo inquiry: I would like to reserve this lot." : "Demo inquiry: is bank financing available for this lot?", status: "new", createdAt: now };
});
const seed = {
  version: 1,
  project: { id: 1, name: "Sunrise Hills", description: "Demo subdivision: lots along Sunrise Avenue and around Ridge Court, opposite Sunrise Park.", siteModelUrl: null, createdAt: now },
  blocks,
  lots,
  roads: plan.roads.map((r, i) => ({ id: i + 1, projectId: 1, name: r.name, widthM: r.widthM, points: r.points, endRadiusM: r.endRadiusM ?? null })),
  amenities: plan.amenities.map((a, i) => ({ id: i + 1, projectId: 1, type: a.type, name: a.name, polygon: a.polygon })),
  models,
  inquiries,
  users: [
    { id: 1, email: "admin@lots.local", password: "admin123", role: "admin" },
    { id: 2, email: "staff@lots.local", password: "staff1234", role: "staff" },
  ],
};
fs.writeFileSync(path.join(pub, "demo/seed.json"), JSON.stringify(seed));
console.log(`Exported ${lots.length} lots, ${models.length} models`);
