import { Router } from "express";
import { prisma } from "../index.js";
import { serializeLot } from "./lots.js";

export const publicRoutes = Router();

publicRoutes.get("/projects", async (_req, res) => {
  const projects = await prisma.project.findMany({ select: { id: true, name: true } });
  res.json(projects);
});

publicRoutes.get("/projects/:id", async (req, res) => {
  const project = await prisma.project.findUnique({
    where: { id: Number(req.params.id) },
    include: { blocks: { include: { lots: { include: { models: true } } } }, roads: true, amenities: true },
  });
  if (!project) return res.status(404).json({ error: "Project not found" });
  res.json({
    ...project,
    roads: project.roads.map((r) => ({ ...r, points: JSON.parse(r.points) as number[][] })),
    amenities: project.amenities.map((a) => ({ ...a, polygon: JSON.parse(a.polygon) as number[][] })),
    blocks: project.blocks.map((b) => ({
      ...b,
      lots: b.lots.map((l) => ({ ...serializeLot(l), modelIds: l.models.map((m) => m.houseModelId) })),
    })),
  });
});
