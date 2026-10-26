import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import rateLimit from "express-rate-limit";
import { prisma, JWT_SECRET, requireAuth, useHttps } from "../index.js";

export const authRoutes = Router();

// created here (not in index.ts) so it exists when this module is evaluated
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.LOGIN_RATE_LIMIT) || 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many login attempts. Try again in a few minutes." },
});

authRoutes.post("/login", loginLimiter, async (req, res) => {
  const { email, password } = req.body ?? {};
  const user = email ? await prisma.user.findUnique({ where: { email: String(email) } }) : null;
  if (!user || !(await bcrypt.compare(String(password ?? ""), user.passwordHash))) {
    return res.status(401).json({ error: "Invalid email or password" });
  }
  const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: "7d" });
  res.cookie("token", token, { httpOnly: true, sameSite: "lax", secure: useHttps, maxAge: 7 * 864e5 });
  res.json({ id: user.id, email: user.email, role: user.role });
});

authRoutes.post("/logout", (_req, res) => {
  res.clearCookie("token");
  res.json({ ok: true });
});

authRoutes.get("/me", requireAuth, (req, res) => res.json((req as any).user));
