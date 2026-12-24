// The shape of the land: lots are graded to their elevation, the pad blends between them,
// and low hills rise toward the edge of the site model.
import type { Relief } from "./city/relief";
import type { Amenity, Lot } from "../api";
import { makeCoast, makeDensity, makeFrame } from "./city/frame";
import { centroid, distToEdges, lineOf, pointInPoly, polyRadius, type P, type SceneRoad } from "./geo";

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

export const MARGIN = 38; // the graded land extends this far beyond the lots
const FLAT = 12; // graded pad around the lots
const PLAIN = 11; // the city lies this far below the lowest lot
export const SEA_DROP = 15.5; // and the sea this far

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

/**
 * Roads are cut level across their width (with the footpaths) and run at a smoothed grade along their length.
 * Returns, per 1 m cell, the road level and how strongly it overrides the land (1 under the road and paths,
 * easing to 0 over a short embankment), so no slope of land can rise through the asphalt.
 */
function makeRoadBed(roads: SceneRoad[], lots: Lot[], grade: (x: number, z: number) => number, b: SiteBounds) {
  if (!roads.length) return null;
  const BANK = 7; // width of the slope from the road edge back to the natural grade
  const pad = 150, x0 = Math.floor(b.minX - pad), z0 = Math.floor(b.minZ - pad);
  const W = Math.ceil(b.maxX + pad) - x0 + 1, H = Math.ceil(b.maxZ + pad) - z0 + 1;
  const level = new Float32Array(W * H), weight = new Float32Array(W * H), best = new Float32Array(W * H).fill(1e9);
  // the bank never reaches under a lot: a lot keeps its own pad level
  const onLot = new Uint8Array(W * H);
  for (const l of lots) {
    const xs = l.polygon.map((p) => p[0]), zs = l.polygon.map((p) => p[1]);
    for (let z = Math.floor(Math.min(...zs)); z <= Math.ceil(Math.max(...zs)); z++) for (let x = Math.floor(Math.min(...xs)); x <= Math.ceil(Math.max(...xs)); x++)
      if (x >= x0 && z >= z0 && x < x0 + W && z < z0 + H && pointInPoly(x, z, l.polygon)) onLot[(z - z0) * W + (x - x0)] = 1;
  }
  for (const r of roads) {
    const line = lineOf(r);
    // grade along the centre line, smoothed so the road has no bumps
    const raw = line.map((p) => grade(p[0], p[1]));
    const ys = raw.map((_, i) => {
      let s = 0, n = 0;
      for (let k = Math.max(0, i - 10); k <= Math.min(raw.length - 1, i + 10); k++) { s += raw[k]; n++; }
      return s / n;
    });
    const flat = r.widthM / 2 + 3.4; // carriageway, kerb and footpath
    const stamp = (cx: number, cz: number, y: number, inner: number) => {
      const reach = inner + BANK;
      for (let z = Math.floor(cz - reach); z <= Math.ceil(cz + reach); z++) for (let x = Math.floor(cx - reach); x <= Math.ceil(cx + reach); x++) {
        if (x < x0 || z < z0 || x >= x0 + W || z >= z0 + H) continue;
        const d = Math.hypot(x - cx, z - cz), k = (z - z0) * W + (x - x0);
        if (d > reach || (onLot[k] && d > inner)) continue;
        const w = 1 - smooth(inner, reach, d);
        if (w > weight[k] || (w === weight[k] && d < best[k])) { weight[k] = w; level[k] = y; best[k] = d; }
      }
    };
    line.forEach((p, i) => stamp(p[0], p[1], ys[i], flat));
    if (r.endRadiusM) { const e = line[line.length - 1]; stamp(e[0], e[1], ys[ys.length - 1], r.endRadiusM + 3.4); }
  }
  const at = (arr: Float32Array, x: number, z: number) => {
    const fx = x - x0, fz = z - z0;
    if (fx < 0 || fz < 0 || fx >= W - 1 || fz >= H - 1) return null;
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const a = arr[j * W + i], c = arr[j * W + i + 1], d = arr[(j + 1) * W + i], e = arr[(j + 1) * W + i + 1];
    return a + (c - a) * u + (d - a) * v + (a - c - d + e) * u * v;
  };
  return (x: number, z: number, y: number) => {
    const w = at(weight, x, z);
    if (!w) return y;
    // inside the bed use the level of the nearest road point (exact), on the bank ease toward the land
    const fx = Math.round(x - x0), fz = Math.round(z - z0);
    const lv = level[Math.min(H - 1, Math.max(0, fz)) * W + Math.min(W - 1, Math.max(0, fx))];
    return y + (lv - y) * Math.min(1, w);
  };
}

/** Distance from a point to the nearest road surface edge (carriageway, kerb and footpath), negative on it. */
export function makeRoadDistance(roads: SceneRoad[]) {
  const lines = roads.map((r) => ({ r, line: lineOf(r) }));
  return (x: number, z: number) => {
    let d = Infinity;
    for (const { r, line } of lines) {
      const flat = r.widthM / 2 + 3.4;
      for (const p of line) d = Math.min(d, Math.hypot(x - p[0], z - p[1]) - flat);
      if (r.endRadiusM) { const e = line[line.length - 1]; d = Math.min(d, Math.hypot(x - e[0], z - e[1]) - (r.endRadiusM + 3.4)); }
    }
    return d;
  };
}

/** The roomiest spot in the park: furthest from both its edge and any road. */
function roomiestSpot(polygon: P[], roadDist: (x: number, z: number) => number) {
  const xs = polygon.map((p) => p[0]), zs = polygon.map((p) => p[1]);
  let best = { x: xs[0], z: zs[0], r: 0 };
  for (let z = Math.min(...zs); z <= Math.max(...zs); z += 1) for (let x = Math.min(...xs); x <= Math.max(...xs); x += 1) {
    if (!pointInPoly(x, z, polygon)) continue;
    const r = Math.min(distToEdges(x, z, polygon), roadDist(x, z));
    if (r > best.r) best = { x, z, r };
  }
  return best;
}

/** Where a park's pond goes and how big it is, or null when the park has no room for one. */
export function pondOf(a: Amenity, roads: SceneRoad[]) {
  if (a.type !== "park") return null;
  const spot = roomiestSpot(a.polygon as P[], makeRoadDistance(roads));
  return spot.r > 6 ? { cx: spot.x, cz: spot.z, r: Math.min(10, (spot.r - 3.5) * 0.85) } : null;
}

export function makeGround(lots: Lot[], b: SiteBounds, roads: SceneRoad[] = [], amenities: Amenity[] = [], relief: Relief | null = null) {
  const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
  const halfX = (b.maxX - b.minX) / 2 + MARGIN, halfZ = (b.maxZ - b.minZ) / 2 + MARGIN;
  const rect = { x0: b.minX - FLAT, x1: b.maxX + FLAT, z0: b.minZ - FLAT, z1: b.maxZ + FLAT };
  const grade = makeGrade(lots, b);
  /** Distance outside the graded pad, 0 inside it. */
  const outside = (x: number, z: number) => Math.hypot(Math.max(rect.x0 - x, 0, x - rect.x1), Math.max(rect.z0 - z, 0, z - rect.z1));
  const low = Math.min(...lots.map((l) => l.elevation));
  const sea = low - SEA_DROP, plain = low - PLAIN;
  const frame = makeFrame(b), coast = makeCoast(frame), density = makeDensity(frame);
  /**
   * The land around the site: the subdivision stands on a hill above the city, streets fall away to the
   * waterfront, forested hills close the view inland and mountains rise across the bay.
   */
  const country = (x: number, z: number) => {
    const [u, v] = frame.toUV(x, z);
    const r = Math.hypot(u, v), cd = coast(u, v);
    const roll = fbm(x * 0.0052 - 5.3, z * 0.0052 + 2.9, 3) - 0.5, bump = fbm(x * 0.013 + 3.1, z * 0.013 - 7.7, 2) - 0.5;
    const flat = 1 - density(u, v);
    let y = plain + (roll * 17 + bump * 4) * (0.12 + 0.88 * flat) * smooth(40, 260, cd);
    // inland (behind and to the right of the site) the suburbs climb toward the hills
    const back = smooth(-140, -900, v) * smooth(-900, -100, u) + smooth(frame.hu + 250, frame.hu + 1100, u) * (1 - smooth(frame.hv + 500, frame.hv + 1250, v) * 0.45);
    y += 14 * smooth(0, 1, back);
    const inland = Math.max(smooth(-hv0 - 420, -hv0 - 1300, v), smooth(frame.hu + 620, frame.hu + 1500, u));
    const rise = cd > 0 ? Math.min(1, cd / 1500) : 0; // mountains climb from the shore over a kilometre or more, never as a wall
    const hills = inland * smooth(0, 60, cd) * (0.25 + 0.75 * rise), across = r > 3200 ? rise * Math.min(1, Math.pow((r - 3200) / 3900, 0.8)) : 0;
    if (relief) {
      // real ridges and valleys (see city/relief.ts): foothills inland, the high range across the bay
      if (hills || across) {
        const e = relief(u, v);
        y += Math.max(hills * (10 + 700 * Math.max(0, e - 0.14) * smooth(650, 3600, r)), across * (30 + 1240 * Math.max(0, e - 0.05)));
      }
    } else if (hills || across) {
      // the same, computed: sharp crests only where the land is already high
      const wx = x + (fbm(x * 0.0009 + 21, z * 0.0009, 2) - 0.5) * 420, wz = z + (fbm(x * 0.0009, z * 0.0009 + 33, 2) - 0.5) * 420;
      const mass = smooth(0.22, 0.86, fbm(wx * 0.00055 + 8, wz * 0.00055 - 3, 3));
      const spur = 1 - Math.abs(fbm(wx * 0.0016 - 4, wz * 0.0016 + 6, 3) * 2 - 1);
      const ridge = mass * (0.62 + 0.38 * spur) + 0.05 * spur;
      y += hills * (16 + 120 * ridge + 300 * smooth(1400, 4600, r) * ridge) + across * (60 + 640 * ridge);
    }
    const isle = Math.max(smooth(hv0 + 1000, hv0 + 1300, v), smooth(-frame.hu - 700, -frame.hu - 900, u)) * (1 - smooth(3000, 3300, r));
    if (cd > 0 && isle > 0) y += isle * smooth(10, 130, cd) * (26 + 60 * roll + 22 * bump);
    // the shore: beach and sea wall down to the water, then the sea bed
    if (cd < 90) y = cd > 0 ? sea + 0.05 + (y - sea) * smooth(-4, 70, cd) : sea - Math.min(14, -cd * 0.16) - 0.05;
    return y;
  };
  const hv0 = frame.hv;
  const land = (x: number, z: number) => {
    const d = outside(x, z);
    if (d <= 0) return grade(x, z);
    const far = country(x, z);
    if (d > 420) return far;
    // the hill the site stands on eases into the city around it
    const g = grade(x, z);
    const [, v] = frame.toUV(x, z);
    const k = smooth(8, v > 0 ? 400 : 300, d);
    const knoll = (fbm(x * 0.02 + 3.1, z * 0.02 - 7.7, 3) - 0.42) * 5 * smooth(6, 40, d) * (1 - smooth(60, 260, d));
    return g + (far - g) * k + knoll;
  };
  const bed = makeRoadBed(roads, lots, land, b);
  const cut = bed ? (x: number, z: number) => bed(x, z, land(x, z)) : land;
  // ponds lie in a level hollow, so the water meets its bank all the way round
  const ponds = amenities.map((a) => pondOf(a, roads)).filter((p): p is NonNullable<typeof p> => !!p).map((p) => ({ ...p, y: cut(p.cx, p.cz) }));
  /** Finished ground level anywhere in the world. */
  const heightAt = ponds.length
    ? (x: number, z: number) => {
        let y = cut(x, z);
        for (const p of ponds) {
          const d = Math.hypot((x - p.cx) / 1.15, (z - p.cz) / 0.85);
          if (d < p.r * 1.3 + 8) y += (p.y - y) * (1 - smooth(p.r * 1.3, p.r * 1.3 + 8, d));
        }
        return y;
      }
    : cut;
  /** True on the land, false past the rounded edge of the site model. */
  const inside = (x: number, z: number, inset = 0) => {
    const u = Math.abs(x - cx) / (halfX - inset), v = Math.abs(z - cz) / (halfZ - inset);
    return Math.pow(u, CORNER) + Math.pow(v, CORNER) < 1;
  };
  return { cx, cz, halfX, halfZ, rect, heightAt, outside, inside, sea, plain, frame, coast, density };
}
/** Exponent of the superellipse that outlines the land: higher is squarer. */
export const CORNER = 5;
export type Ground = ReturnType<typeof makeGround>;
