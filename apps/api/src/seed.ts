import "dotenv/config";
import { PrismaClient, LotStatus } from "@prisma/client";
import bcrypt from "bcryptjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeHouseGlb, makeThumbSvg } from "./placeholders.js";
import { designSubdivision, padElevation, shoelace } from "./layout.js";

const prisma = new PrismaClient();
const here = path.dirname(fileURLToPath(import.meta.url));
const uploads = path.resolve(here, "../../../uploads");

export const ADMIN_EMAIL = "admin@lots.local";
export const ADMIN_PASSWORD = "admin123";
export const STAFF_EMAIL = "staff@lots.local";
export const STAFF_PASSWORD = "staff1234";

const area = (p: number[][]) => {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, z1] = p[i], [x2, z2] = p[(i + 1) % p.length];
    s += x1 * z2 - x2 * z1;
  }
  return Math.abs(s) / 2;
};

async function main() {
  fs.mkdirSync(path.join(uploads, "models"), { recursive: true });
  fs.mkdirSync(path.join(uploads, "thumbs"), { recursive: true });

  // wipe in dependency order so seed is re-runnable
  await prisma.inquiry.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.lotHouseModel.deleteMany();
  await prisma.lot.deleteMany();
  await prisma.road.deleteMany();
  await prisma.amenity.deleteMany();
  await prisma.block.deleteMany();
  await prisma.project.deleteMany();
  await prisma.houseModel.deleteMany();
  await prisma.user.deleteMany();

  await prisma.user.create({
    data: { email: ADMIN_EMAIL, passwordHash: await bcrypt.hash(ADMIN_PASSWORD, 10), role: "admin" },
  });

  await prisma.user.create({
    data: { email: STAFF_EMAIL, passwordHash: await bcrypt.hash(STAFF_PASSWORD, 10), role: "staff" },
  });

  const defs = [
    { kind: "cottage" as const, name: "Cottage", area: 64, bed: 2, bath: 1, desc: "Single-storey starter home with a front porch and a chimney.", pal: { wall: "#efe6d2", wall2: "#d9c9a8", roof: "#8e4b3a", trim: "#fbfaf6", door: "#5b3a29" } },
    { kind: "family" as const, name: "Family Two-Storey", area: 162, bed: 3, bath: 2, desc: "Two storeys with an attached single garage and three bedrooms upstairs.", pal: { wall: "#e9ecee", wall2: "#c9d2d6", roof: "#3d4652", trim: "#ffffff", door: "#2f4a5c" } },
    { kind: "villa" as const, name: "Grand Villa", area: 228, bed: 4, bath: 3, desc: "L-shaped two-storey villa with a flat-roofed living wing and a covered entrance.", pal: { wall: "#f4f3ef", wall2: "#cfc6b5", roof: "#455c4f", trim: "#ffffff", door: "#6b4a33" } },
  ];
  const models = [];
  for (const d of defs) {
    fs.writeFileSync(path.join(uploads, "models", `${d.kind}.glb`), makeHouseGlb(d.kind, d.pal));
    fs.writeFileSync(path.join(uploads, "thumbs", `${d.kind}.svg`), makeThumbSvg(d.kind, d.name, d.pal));
    models.push(
      await prisma.houseModel.create({
        data: {
          name: d.name, description: d.desc, floorAreaSqm: d.area, bedrooms: d.bed, bathrooms: d.bath,
          glbUrl: `/uploads/models/${d.kind}.glb`, thumbnailUrl: `/uploads/thumbs/${d.kind}.svg`,
        },
      }),
    );
  }

  const project = await prisma.project.create({
    data: { name: "Sunrise Hills", description: "Demo subdivision: lots along Sunrise Avenue and around Ridge Court, opposite Sunrise Park." },
  });
  const plan = designSubdivision();
  for (const r of plan.roads) {
    await prisma.road.create({ data: { projectId: project.id, name: r.name, widthM: r.widthM, points: JSON.stringify(r.points), endRadiusM: r.endRadiusM ?? null } });
  }
  for (const am of plan.amenities) {
    await prisma.amenity.create({ data: { projectId: project.id, type: am.type, name: am.name, polygon: JSON.stringify(am.polygon) } });
  }
  // footprints (width along the frontage x depth) including porch and garage, used for the fit check
  const footprints = [[8.5, 10.2], [13.5, 10.5], [11.5, 15.5]];
  let idx = 0, total = 0;
  for (const [blockName, defsInBlock] of plan.lots) {
    const block = await prisma.block.create({ data: { projectId: project.id, name: blockName } });
    let n = 1;
    for (const l of defsInBlock) {
      idx++;
      const a = +shoelace(l.polygon).toFixed(1);
      const e = l.polygon.map((p, i) => { const q = l.polygon[(i + 1) % 4]; return Math.hypot(q[0] - p[0], q[1] - p[1]); });
      const width = Math.min(e[0], e[2]) - 2.4, depth = Math.min(e[1], e[3]) - 5; // 1.2 m side, 3 m front, 2 m rear setbacks
      const status: LotStatus = idx % 7 === 0 ? "sold" : idx % 4 === 0 ? "reserved" : idx % 9 === 0 ? "sold" : "available";
      const premium = 1 + (l.kind === "bulb" ? 0.06 : l.kind === "court" ? 0.03 : 0) + (l.notes?.includes("Park") ? 0.05 : 0) + (l.notes?.includes("Corner") ? 0.04 : 0);
      const price = Math.round((a * 18000 * premium) / 10000) * 10000;
      const letter = blockName.slice(-1);
      const lot = await prisma.lot.create({
        data: { blockId: block.id, lotNumber: `${letter}-${String(n).padStart(2, "0")}`, areaSqm: a, price, status, polygon: JSON.stringify(l.polygon), elevation: padElevation(l.polygon), notes: l.notes },
      });
      const fit = models.filter((_, i) => footprints[i][0] <= width && footprints[i][1] <= depth);
      if (fit.length) await prisma.lotHouseModel.createMany({ data: fit.map((m) => ({ lotId: lot.id, houseModelId: m.id })) });
      n++;
      total++;
    }
  }
  const sample = await prisma.lot.findMany({ where: { status: "available" }, take: 3, orderBy: { id: "asc" } });
  const people = [["Maria Santos", "maria@example.com", "reservation"], ["Juan Dela Cruz", "juan@example.com", "inquiry"], ["Ana Reyes", "ana@example.com", "inquiry"]] as const;
  for (const [i, lot] of sample.entries()) {
    const [name, email, type] = people[i];
    await prisma.inquiry.create({ data: { lotId: lot.id, name, email, type, phone: "0917 000 000" + i, message: type === "reservation" ? "Demo inquiry: I would like to reserve this lot." : "Demo inquiry: is bank financing available for this lot?" } });
  }
  console.log(`Seeded project, ${total} lots, ${models.length} models. Admin: ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}; staff: ${STAFF_EMAIL} / ${STAFF_PASSWORD}`);
}

main().finally(() => prisma.$disconnect());
