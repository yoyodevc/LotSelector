import { Router } from "express";
import { prisma, requireAuth, requireAdmin, audit } from "../index.js";

export const lotRoutes = Router();

export function serializeLot<T extends { polygon: string; models?: any }>(lot: T) {
  const { models: _m, ...rest } = lot as any;
  return { ...rest, polygon: JSON.parse(lot.polygon) as number[][] };
}

function parseBody(b: any) {
  const polygon = b.polygon;
  if (!Array.isArray(polygon) || polygon.length < 3 || !polygon.every((p: any) => Array.isArray(p) && p.length === 2 && p.every((n: any) => Number.isFinite(Number(n))))) {
    throw Object.assign(new Error("polygon must be an array of at least 3 [x,z] points"), { status: 400 });
  }
  const status = ["available", "reserved", "sold"].includes(b.status) ? b.status : "available";
  return {
    blockId: Number(b.blockId),
    lotNumber: String(b.lotNumber ?? "").trim(),
    areaSqm: Number(b.areaSqm),
    price: Number(b.price),
    status,
    polygon: JSON.stringify(polygon.map((p: any) => [Number(p[0]), Number(p[1])])),
    elevation: Number(b.elevation ?? 0),
    notes: b.notes ? String(b.notes) : null,
  };
}

const include = { models: { include: { houseModel: true } } };

lotRoutes.get("/:id", async (req, res) => {
  const lot = await prisma.lot.findUnique({ where: { id: Number(req.params.id) }, include: { ...include, block: true } });
  if (!lot) return res.status(404).json({ error: "Lot not found" });
  res.json({ ...serializeLot(lot), models: lot.models.map((m) => m.houseModel) });
});

async function setModels(lotId: number, ids: unknown) {
  if (!Array.isArray(ids)) return;
  await prisma.lotHouseModel.deleteMany({ where: { lotId } });
  const unique = [...new Set(ids.map(Number))].filter(Number.isFinite);
  if (unique.length) await prisma.lotHouseModel.createMany({ data: unique.map((houseModelId) => ({ lotId, houseModelId })) });
}

lotRoutes.post("/", requireAuth, async (req, res, next) => {
  try {
    const lot = await prisma.lot.create({ data: parseBody(req.body) });
    await setModels(lot.id, req.body.modelIds);
    await audit(req, "create", "lot", lot.id, { lotNumber: lot.lotNumber });
    res.status(201).json(serializeLot(lot));
  } catch (e) { next(e); }
});

lotRoutes.put("/:id", requireAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const lot = await prisma.lot.update({ where: { id }, data: parseBody(req.body) });
    await setModels(id, req.body.modelIds);
    await audit(req, "update", "lot", id, { lotNumber: lot.lotNumber });
    res.json(serializeLot(lot));
  } catch (e) { next(e); }
});

lotRoutes.patch("/:id/status", requireAuth, async (req, res, next) => {
  try {
    const { status } = req.body ?? {};
    if (!["available", "reserved", "sold"].includes(status)) return res.status(400).json({ error: "Invalid status" });
    const lot = await prisma.lot.update({ where: { id: Number(req.params.id) }, data: { status } });
    await audit(req, "status", "lot", lot.id, { lotNumber: lot.lotNumber, to: status });
    res.json(serializeLot(lot));
  } catch (e) { next(e); }
});

lotRoutes.delete("/:id", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const gone = await prisma.lot.delete({ where: { id: Number(req.params.id) } });
    await audit(req, "delete", "lot", gone.id, { lotNumber: gone.lotNumber });
    res.json({ ok: true });
  } catch (e) { next(e); }
});
