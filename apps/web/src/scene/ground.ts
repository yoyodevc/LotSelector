// The shape of the land: lots are graded to their elevation, the pad blends between them,
// and low hills rise toward the edge of the site model.
import type { Lot } from "../api";
import { centroid, polyRadius } from "./geo";

export interface SiteBounds { minX: number; maxX: number; minZ: number; maxZ: number }

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
export const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const hash = (x: number, z: number) => {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
function vnoise(x: number, z: number) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash(xi, zi), b = hash(xi + 1, zi), c = hash(xi, zi + 1), d = hash(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x: number, z: number, oct = 5) {
  let amp = 0.5, f = 1, sum = 0, norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise(x * f + i * 17.3, z * f - i * 9.1);
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}

export const MARGIN = 38; // the land extends this far beyond the lots
const FLAT = 12; // graded pad around the lots
const RELIEF = 5; // scale of the knolls right around the site, in meters
export const BASE_Y = -3.2; // lowest the ground goes
const FAR_START = 60; // where the surrounding country starts to roll

/**
 * Finished ground level from the lots' elevation field: each lot is flat at its own elevation and the
 * ground between lots is a distance-weighted blend. All lots at 0 gives a flat pad, as before.
 */
function makeGrade(lots: Lot[], b: SiteBounds) {
  if (lots.every((l) => !l.elevation)) return () => 0;
  const pts = lots.map((l) => { const [x, z] = centroid(l.polygon); return { x, z, r: polyRadius(l.polygon) * 0.6, e: l.elevation }; });
  const raw = (x: number, z: number) => {
    let sw = 0, se = 0;
    for (const p of pts) {
      const d = Math.max(0, Math.hypot(x - p.x, z - p.z) - p.r);
      if (d < 0.01) return p.e;
      const w = 1 / (d * d * d);
      sw += w;
      se += w * p.e;
    }
    return se / sw;
  };
  // sampled once on a 2 m grid, then read with bilinear filtering
  const step = 2, pad = MARGIN + 4;
  const x0 = b.minX - pad, z0 = b.minZ - pad;
  const W = Math.ceil((b.maxX - b.minX + pad * 2) / step) + 1, H = Math.ceil((b.maxZ - b.minZ + pad * 2) / step) + 1;
  const grid = new Float32Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) grid[j * W + i] = raw(x0 + i * step, z0 + j * step);
  return (x: number, z: number) => {
    const fx = Math.min(W - 1.001, Math.max(0, (x - x0) / step)), fz = Math.min(H - 1.001, Math.max(0, (z - z0) / step));
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const a = grid[j * W + i], bb = grid[j * W + i + 1], c = grid[(j + 1) * W + i], d = grid[(j + 1) * W + i + 1];
    return a + (bb - a) * u + (c - a) * v + (a - bb - c + d) * u * v;
  };
}

export function makeGround(lots: Lot[], b: SiteBounds) {
  const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
  const halfX = (b.maxX - b.minX) / 2 + MARGIN, halfZ = (b.maxZ - b.minZ) / 2 + MARGIN;
  const rect = { x0: b.minX - FLAT, x1: b.maxX + FLAT, z0: b.minZ - FLAT, z1: b.maxZ + FLAT };
  const grade = makeGrade(lots, b);
  /** Distance outside the graded pad, 0 inside it. */
  const outside = (x: number, z: number) => Math.hypot(Math.max(rect.x0 - x, 0, x - rect.x1), Math.max(rect.z0 - z, 0, z - rect.z1));
  const heightAt = (x: number, z: number) => {
    const d = outside(x, z);
    const g = grade(x, z);
    if (d <= 0) return g;
    const base = fbm(x * 0.012 + 3.1, z * 0.012 - 7.7, 4);
    const detail = fbm(x * 0.06, z * 0.06, 2) * 0.12;
    // knolls start right past the graded pad, so the site reads as cut into real land
    const near = smooth(0, MARGIN + 10, d) * (RELIEF * 0.4 + RELIEF * 3.2 * Math.pow(base, 1.6) + RELIEF * detail);
    if (d < FAR_START) return g + near;
    // past the site the land keeps going: rolling hills, then a range of mountains that closes the horizon
    const roll = fbm(x * 0.0045 - 5.3, z * 0.0045 + 2.9, 5);
    const ridge = 1 - Math.abs(fbm(x * 0.0018 + 8, z * 0.0018 - 3, 5) * 2 - 1);
    const far = smooth(FAR_START, FAR_START + 220, d) * 48 * Math.pow(roll, 1.5) + smooth(300, 1100, d) * 260 * Math.pow(ridge, 2.2);
    return g + near + far;
  };
  /** True on the land, false past the rounded edge of the site model. */
  const inside = (x: number, z: number, inset = 0) => {
    const u = Math.abs(x - cx) / (halfX - inset), v = Math.abs(z - cz) / (halfZ - inset);
    return Math.pow(u, CORNER) + Math.pow(v, CORNER) < 1;
  };
  return { cx, cz, halfX, halfZ, rect, heightAt, outside, inside };
}
/** Exponent of the superellipse that outlines the land: higher is squarer. */
export const CORNER = 5;
export type Ground = ReturnType<typeof makeGround>;
