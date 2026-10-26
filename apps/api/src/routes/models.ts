import { Router } from "express";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { prisma, requireAuth, requireAdmin, audit, uploadsDir } from "../index.js";

export const modelRoutes = Router();

const upload = multer({
  limits: { fileSize: 50 * 1024 * 1024 },
  storage: multer.diskStorage({
    destination: (_req, file, cb) => cb(null, path.join(uploadsDir, file.fieldname === "glb" ? "models" : "thumbs")),
    filename: (_req, file, cb) =>
      cb(null, `${Date.now()}-${crypto.randomBytes(3).toString("hex")}${path.extname(file.originalname).toLowerCase()}`),
  }),
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const ok = file.fieldname === "glb" ? [".glb"] : [".png", ".jpg", ".jpeg", ".webp", ".svg"];
    if (ok.includes(ext)) cb(null, true);
    else cb(new Error(`Unsupported file type ${ext}`) as any, false);
  },
}).fields([{ name: "glb", maxCount: 1 }, { name: "thumbnail", maxCount: 1 }]);

const files = (req: any) => req.files as Record<string, Express.Multer.File[]> | undefined;

/** GLB files start with the ASCII magic "glTF"; reject (and delete) anything else. */
function checkGlb(f?: Record<string, Express.Multer.File[]>) {
  const file = f?.glb?.[0];
  if (!file) return true;
  const fd = fs.openSync(file.path, "r");
  const buf = Buffer.alloc(4);
  fs.readSync(fd, buf, 0, 4, 0);
  fs.closeSync(fd);
  if (buf.toString("ascii") === "glTF") return true;
  for (const list of Object.values(f ?? {})) for (const x of list) fs.rm(x.path, () => {});
  return false;
}

function fields(b: any) {
  return {
    name: String(b.name ?? "").trim(),
    description: b.description ? String(b.description) : null,
    floorAreaSqm: Number(b.floorAreaSqm) || 0,
    bedrooms: Number(b.bedrooms) || 0,
    bathrooms: Number(b.bathrooms) || 0,
  };
}

function removeFile(url?: string | null) {
  if (!url?.startsWith("/uploads/")) return;
  fs.rm(path.join(uploadsDir, url.slice("/uploads/".length)), () => {});
}

modelRoutes.get("/", async (_req, res) => res.json(await prisma.houseModel.findMany({ orderBy: { id: "asc" } })));

modelRoutes.get("/:id", async (req, res) => {
  const m = await prisma.houseModel.findUnique({ where: { id: Number(req.params.id) } });
  if (!m) return res.status(404).json({ error: "Model not found" });
  res.json(m);
});

modelRoutes.post("/", requireAuth, upload, async (req, res, next) => {
  try {
    const f = files(req);
    if (!checkGlb(f)) return res.status(400).json({ error: "The 3D file is not a valid .glb" });
    const data = fields(req.body);
    if (!data.name) return res.status(400).json({ error: "Name is required" });
    const m = await prisma.houseModel.create({
      data: {
        ...data,
        glbUrl: f?.glb?.[0] ? `/uploads/models/${f.glb[0].filename}` : null,
        thumbnailUrl: f?.thumbnail?.[0] ? `/uploads/thumbs/${f.thumbnail[0].filename}` : null,
      },
    });
    await audit(req, "create", "house_model", m.id, { name: m.name });
    res.status(201).json(m);
  } catch (e) { next(e); }
});

modelRoutes.put("/:id", requireAuth, upload, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const old = await prisma.houseModel.findUnique({ where: { id } });
    if (!old) return res.status(404).json({ error: "Model not found" });
    const f = files(req);
    if (!checkGlb(f)) return res.status(400).json({ error: "The 3D file is not a valid .glb" });
    const data: any = fields(req.body);
    if (f?.glb?.[0]) { data.glbUrl = `/uploads/models/${f.glb[0].filename}`; removeFile(old.glbUrl); }
    if (f?.thumbnail?.[0]) { data.thumbnailUrl = `/uploads/thumbs/${f.thumbnail[0].filename}`; removeFile(old.thumbnailUrl); }
    const upd = await prisma.houseModel.update({ where: { id }, data });
    await audit(req, "update", "house_model", id, { name: upd.name });
    res.json(upd);
  } catch (e) { next(e); }
});

modelRoutes.delete("/:id", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const old = await prisma.houseModel.delete({ where: { id: Number(req.params.id) } });
    removeFile(old.glbUrl);
    removeFile(old.thumbnailUrl);
    await audit(req, "delete", "house_model", old.id, { name: old.name });
    res.json({ ok: true });
  } catch (e) { next(e); }
});
