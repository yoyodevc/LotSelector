import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { authRoutes } from "./routes/auth.js";
import { publicRoutes } from "./routes/public.js";
import { lotRoutes } from "./routes/lots.js";
import { modelRoutes } from "./routes/models.js";
import { inquiryRoutes } from "./routes/inquiries.js";
import { adminRoutes } from "./routes/admin.js";

export const isProd = process.env.NODE_ENV === "production";
// set HTTPS=true when the site is served over https (enables HSTS, upgrade-insecure-requests and secure cookies)
export const useHttps = process.env.HTTPS === "true";

// fail fast on unsafe production config
if (isProd) {
  const secret = process.env.JWT_SECRET ?? "";
  if (secret.length < 32 || /change-me|dev-secret/i.test(secret)) {
    console.error("JWT_SECRET must be set to a random string of at least 32 characters in production.");
    process.exit(1);
  }
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is required.");
    process.exit(1);
  }
}

export const prisma = new PrismaClient();
export const JWT_SECRET = process.env.JWT_SECRET || "dev-secret";
const here = path.dirname(fileURLToPath(import.meta.url));
export const uploadsDir = path.resolve(here, "../../../uploads");
const webDist = path.resolve(here, "../../web/dist");
fs.mkdirSync(path.join(uploadsDir, "models"), { recursive: true });
fs.mkdirSync(path.join(uploadsDir, "thumbs"), { recursive: true });

const app = express();
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
app.disable("x-powered-by");
app.use(
  helmet({
    // the 3D viewer needs inline styles, blob workers/textures and (optionally) Google Fonts
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        imgSrc: ["'self'", "data:", "blob:"],
        connectSrc: ["'self'", "blob:", "data:"],
        workerSrc: ["'self'", "blob:"],
        objectSrc: ["'none'"],
        frameAncestors: ["'self'"],
        upgradeInsecureRequests: useHttps ? [] : null,
      },
    },
    crossOriginResourcePolicy: { policy: "same-site" },
    strictTransportSecurity: useHttps,
  }),
);
app.use(compression());
app.use(cors({ origin: process.env.WEB_ORIGIN || "http://localhost:5173", credentials: true }));
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
if (isProd) {
  app.use((req, res, next) => {
    const start = Date.now();
    res.on("finish", () => {
      if (req.path.startsWith("/api")) console.log(`${new Date().toISOString()} ${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - start}ms`);
    });
    next();
  });
}
app.use("/uploads", express.static(uploadsDir, { maxAge: isProd ? "7d" : 0, index: false }));

export function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  try {
    (req as any).user = jwt.verify(req.cookies?.token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: "Not authenticated" });
  }
}

export function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  if ((req as any).user?.role !== "admin") return res.status(403).json({ error: "Admin role required" });
  next();
}

export async function audit(req: express.Request, action: string, entity: string, entityId?: number | null, detail?: unknown) {
  try {
    await prisma.auditLog.create({
      data: { userEmail: (req as any).user?.email ?? "anonymous", action, entity, entityId: entityId ?? null, detail: detail === undefined ? null : JSON.stringify(detail).slice(0, 2000) },
    });
  } catch (e) {
    console.error("audit failed", e);
  }
}

app.get("/api/health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ok" });
  } catch {
    res.status(503).json({ status: "database unavailable" });
  }
});

app.use("/api/auth", authRoutes);
app.use("/api", publicRoutes);
app.use("/api/lots", lotRoutes);
app.use("/api/house-models", modelRoutes);
app.use("/api/inquiries", inquiryRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));

// in production the API also serves the built web app (single process, single port)
if (fs.existsSync(path.join(webDist, "index.html"))) {
  app.use(express.static(webDist, { maxAge: isProd ? "1h" : 0 }));
  app.get("*", (_req, res) => res.sendFile(path.join(webDist, "index.html")));
}

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const status = err.status || (err.code === "LIMIT_FILE_SIZE" ? 413 : 500);
  if (status >= 500) console.error(err);
  // never leak Prisma or stack details to clients
  const message = status >= 500 && isProd ? "Server error" : err.code?.startsWith?.("P") ? "Database error" : err.message || "Server error";
  res.status(status).json({ error: message });
});

const port = Number(process.env.PORT) || 4000;
const server = app.listen(port, () => console.log(`API listening on http://localhost:${port}${isProd ? " (production)" : ""}`));

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    server.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
  });
}
