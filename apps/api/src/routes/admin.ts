import { Router } from "express";
import bcrypt from "bcryptjs";
import { prisma, requireAuth, requireAdmin, audit } from "../index.js";

export const adminRoutes = Router();
adminRoutes.use(requireAuth);

// ---- dashboard
adminRoutes.get("/stats", async (req, res) => {
  const projectId = req.query.projectId ? Number(req.query.projectId) : undefined;
  const where = projectId ? { block: { projectId } } : {};
  const lots = await prisma.lot.findMany({ where, select: { status: true, price: true, areaSqm: true } });
  const by = (s: string) => lots.filter((l) => l.status === s);
  const sum = (a: { price: number }[]) => a.reduce((t, l) => t + l.price, 0);
  const newInquiries = await prisma.inquiry.count({ where: { status: "new" } });
  res.json({
    totalLots: lots.length,
    available: by("available").length,
    reserved: by("reserved").length,
    sold: by("sold").length,
    soldValue: sum(by("sold")),
    reservedValue: sum(by("reserved")),
    availableValue: sum(by("available")),
    totalArea: lots.reduce((t, l) => t + l.areaSqm, 0),
    newInquiries,
  });
});

// ---- audit log (admin only)
adminRoutes.get("/audit", requireAdmin, async (_req, res) => {
  res.json(await prisma.auditLog.findMany({ orderBy: { id: "desc" }, take: 300 }));
});

// ---- projects and blocks
adminRoutes.post("/projects", requireAdmin, async (req, res, next) => {
  try {
    const name = String(req.body?.name ?? "").trim();
    if (!name) return res.status(400).json({ error: "Name is required" });
    const p = await prisma.project.create({ data: { name, description: req.body.description || null } });
    await audit(req, "create", "project", p.id, { name });
    res.status(201).json(p);
  } catch (e) { next(e); }
});
adminRoutes.put("/projects/:id", requireAdmin, async (req, res, next) => {
  try {
    const name = String(req.body?.name ?? "").trim();
    if (!name) return res.status(400).json({ error: "Name is required" });
    const p = await prisma.project.update({ where: { id: Number(req.params.id) }, data: { name, description: req.body.description || null } });
    await audit(req, "update", "project", p.id, { name });
    res.json(p);
  } catch (e) { next(e); }
});
adminRoutes.delete("/projects/:id", requireAdmin, async (req, res, next) => {
  try {
    await prisma.project.delete({ where: { id: Number(req.params.id) } });
    await audit(req, "delete", "project", Number(req.params.id));
    res.json({ ok: true });
  } catch (e) { next(e); }
});
adminRoutes.post("/blocks", requireAdmin, async (req, res, next) => {
  try {
    const name = String(req.body?.name ?? "").trim();
    if (!name) return res.status(400).json({ error: "Name is required" });
    const b = await prisma.block.create({ data: { name, projectId: Number(req.body.projectId) } });
    await audit(req, "create", "block", b.id, { name });
    res.status(201).json(b);
  } catch (e) { next(e); }
});
adminRoutes.put("/blocks/:id", requireAdmin, async (req, res, next) => {
  try {
    const b = await prisma.block.update({ where: { id: Number(req.params.id) }, data: { name: String(req.body?.name ?? "").trim() } });
    await audit(req, "update", "block", b.id, { name: b.name });
    res.json(b);
  } catch (e) { next(e); }
});
adminRoutes.delete("/blocks/:id", requireAdmin, async (req, res, next) => {
  try {
    await prisma.block.delete({ where: { id: Number(req.params.id) } });
    await audit(req, "delete", "block", Number(req.params.id));
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ---- users (admin only)
const safe = (u: { id: number; email: string; role: string }) => ({ id: u.id, email: u.email, role: u.role });
adminRoutes.get("/users", requireAdmin, async (_req, res) => res.json((await prisma.user.findMany({ orderBy: { id: "asc" } })).map(safe)));
adminRoutes.post("/users", requireAdmin, async (req, res, next) => {
  try {
    const { email, password, role } = req.body ?? {};
    if (!/^\S+@\S+\.\S+$/.test(String(email))) return res.status(400).json({ error: "Valid email required" });
    if (String(password ?? "").length < 8) return res.status(400).json({ error: "Password must be at least 8 characters" });
    const u = await prisma.user.create({
      data: { email: String(email), passwordHash: await bcrypt.hash(String(password), 10), role: role === "staff" ? "staff" : "admin" },
    });
    await audit(req, "create", "user", u.id, { email: u.email, role: u.role });
    res.status(201).json(safe(u));
  } catch (e: any) {
    if (e.code === "P2002") return res.status(409).json({ error: "Email already exists" });
    next(e);
  }
});
adminRoutes.put("/users/:id", requireAdmin, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const data: any = {};
    if (req.body.role) data.role = req.body.role === "staff" ? "staff" : "admin";
    if (req.body.password) {
      if (String(req.body.password).length < 8) return res.status(400).json({ error: "Password must be at least 8 characters" });
      data.passwordHash = await bcrypt.hash(String(req.body.password), 10);
    }
    if (id === (req as any).user.id && data.role === "staff") return res.status(400).json({ error: "You cannot demote yourself" });
    const u = await prisma.user.update({ where: { id }, data });
    await audit(req, "update", "user", id, { role: data.role, passwordChanged: !!data.passwordHash });
    res.json(safe(u));
  } catch (e) { next(e); }
});
adminRoutes.delete("/users/:id", requireAdmin, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (id === (req as any).user.id) return res.status(400).json({ error: "You cannot delete yourself" });
    await prisma.user.delete({ where: { id } });
    await audit(req, "delete", "user", id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
