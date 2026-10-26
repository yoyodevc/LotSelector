import { Router } from "express";
import { prisma, requireAuth, audit } from "../index.js";

export const inquiryRoutes = Router();

// tiny in-memory rate limit for the public form: 5 submissions per IP per minute
const hits = new Map<string, number[]>();
function limited(ip: string) {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > 5;
}

inquiryRoutes.post("/", async (req, res, next) => {
  try {
    if (limited(req.ip ?? "")) return res.status(429).json({ error: "Too many requests, try again in a minute" });
    const b = req.body ?? {};
    const name = String(b.name ?? "").trim();
    const email = String(b.email ?? "").trim();
    if (!name || !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: "Name and a valid email are required" });
    const lot = await prisma.lot.findUnique({ where: { id: Number(b.lotId) } });
    if (!lot) return res.status(404).json({ error: "Lot not found" });
    const type = b.type === "reservation" ? "reservation" : "inquiry";
    if (type === "reservation" && lot.status !== "available") return res.status(400).json({ error: "This lot is not available to reserve" });
    const inq = await prisma.inquiry.create({
      data: {
        lotId: lot.id, type, name: name.slice(0, 120), email: email.slice(0, 160),
        phone: b.phone ? String(b.phone).slice(0, 40) : null,
        message: b.message ? String(b.message).slice(0, 2000) : null,
      },
    });
    res.status(201).json({ id: inq.id });
  } catch (e) { next(e); }
});

inquiryRoutes.get("/", requireAuth, async (req, res) => {
  const where = req.query.status ? { status: String(req.query.status) as any } : {};
  const rows = await prisma.inquiry.findMany({
    where, orderBy: { createdAt: "desc" }, take: 500,
    include: { lot: { select: { lotNumber: true, status: true, block: { select: { name: true } } } } },
  });
  res.json(rows);
});

inquiryRoutes.patch("/:id", requireAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const status = req.body?.status;
    if (!["new", "approved", "rejected", "handled"].includes(status)) return res.status(400).json({ error: "Invalid status" });
    const inq = await prisma.inquiry.update({ where: { id }, data: { status } });
    // approving a reservation marks the lot reserved
    if (status === "approved" && inq.type === "reservation") {
      const lot = await prisma.lot.findUnique({ where: { id: inq.lotId } });
      if (lot?.status === "available") {
        await prisma.lot.update({ where: { id: lot.id }, data: { status: "reserved" } });
        await audit(req, "status", "lot", lot.id, { from: "available", to: "reserved", via: `inquiry ${id}` });
      }
    }
    await audit(req, "update", "inquiry", id, { status });
    res.json(inq);
  } catch (e) { next(e); }
});

inquiryRoutes.delete("/:id", requireAuth, async (req, res, next) => {
  try {
    await prisma.inquiry.delete({ where: { id: Number(req.params.id) } });
    await audit(req, "delete", "inquiry", Number(req.params.id));
    res.json({ ok: true });
  } catch (e) { next(e); }
});
