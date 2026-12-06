// Designed demo subdivision: a curving avenue, a cul-de-sac with a turning circle and a park.
// Lots are cut along the road centrelines, so frontages follow the curves and lots on the
// outside of a bend fan out (irregular shapes, like a real plan). Units: meters, x east, z south.

export type P = [number, number];

export interface RoadDef { name: string; widthM: number; points: P[]; endRadiusM?: number }
export interface LotDef { block: string; polygon: P[]; notes: string | null; kind: "street" | "court" | "bulb" }
export interface AmenityDef { type: string; name: string; polygon: P[] }

const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1]];
const mul = (a: P, k: number): P => [a[0] * k, a[1] * k];
const r2 = (p: P): P => [+p[0].toFixed(2), +p[1].toFixed(2)];

/** Uniform Catmull-Rom through the control points, resampled to ~1 m steps. */
export function smoothLine(ctrl: P[], step = 1): P[] {
  const pts: P[] = [];
  const c = [ctrl[0], ...ctrl, ctrl[ctrl.length - 1]];
  for (let i = 1; i < c.length - 2; i++) {
    const [p0, p1, p2, p3] = [c[i - 1], c[i], c[i + 1], c[i + 2]];
    const n = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, cc: number, d: number) => 0.5 * (2 * b + (-a + cc) * t + (2 * a - 5 * b + 4 * cc - d) * t2 + (-a + 3 * b - 3 * cc + d) * t3);
      pts.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  pts.push(ctrl[ctrl.length - 1]);
  return pts;
}

/** Arc-length parametrised polyline: point and left-hand normal at distance s. */
function track(line: P[]) {
  const cum = [0];
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const length = cum[cum.length - 1];
  const at = (s: number) => {
    s = Math.max(0, Math.min(length, s));
    let i = 1;
    while (i < cum.length - 1 && cum[i] < s) i++;
    const a = line[i - 1], b = line[i], seg = cum[i] - cum[i - 1] || 1, t = (s - cum[i - 1]) / seg;
    const p: P = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    // tangent from a wider window so normals turn smoothly
    const j0 = Math.max(0, i - 3), j1 = Math.min(line.length - 1, i + 2);
    const tx = line[j1][0] - line[j0][0], tz = line[j1][1] - line[j0][1], tl = Math.hypot(tx, tz) || 1;
    return { p, t: [tx / tl, tz / tl] as P, n: [-tz / tl, tx / tl] as P };
  };
  return { length, at };
}

// ---- geometry checks used to drop lots that would collide ----
function overlapConvex(a: P[], b: P[]) {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      const ax: P = [-(q[1] - p[1]), q[0] - p[0]];
      const proj = (s: P[]) => s.map((v) => v[0] * ax[0] + v[1] * ax[1]);
      const pa = proj(a), pb = proj(b);
      if (Math.max(...pa) <= Math.min(...pb) + 0.05 || Math.max(...pb) <= Math.min(...pa) + 0.05) return false;
    }
  }
  return true;
}
function distToLine(p: P, line: P[]) {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], dx = b[0] - a[0], dz = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz));
  }
  return best;
}

export function designSubdivision() {
  const SIDEWALK = 3, GAP = 0.6;
  const avenue: RoadDef = { name: "Sunrise Avenue", widthM: 9, points: [[-128, 22], [-70, -6], [-8, 2], [52, 26], [126, 12]] };
  const avenueLine = smoothLine(avenue.points);
  const av = track(avenueLine);

  // cul-de-sac leaves the avenue to the north (negative z)
  const jS = av.length * 0.53;
  const j = av.at(jS);
  const courtStart = j.p;
  const court: RoadDef = { name: "Ridge Court", widthM: 7, endRadiusM: 13, points: [courtStart, add(courtStart, [-2, -30]), add(courtStart, [-12, -62]), add(courtStart, [-20, -86])] };
  const courtLine = smoothLine(court.points);
  const ct = track(courtLine);

  const lots: LotDef[] = [];
  const amenities: AmenityDef[] = [];
  const roadsLines = [{ line: avenueLine, hw: avenue.widthM / 2 }, { line: courtLine, hw: court.widthM / 2 }];
  const bulbC = courtLine[courtLine.length - 1];

  const cut = (tr: ReturnType<typeof track>, side: 1 | -1, s0: number, s1: number, near: number, depth: number): P[] => {
    const a = tr.at(s0 + GAP / 2), b = tr.at(s1 - GAP / 2);
    const na = mul(a.n, side), nb = mul(b.n, side);
    // frontage edge first (along the road), then back to front: matches lotDims in the web app
    const poly: P[] = [add(a.p, mul(na, near)), add(b.p, mul(nb, near)), add(b.p, mul(nb, near + depth)), add(a.p, mul(na, near + depth))];
    return side === 1 ? poly : [poly[1], poly[0], poly[3], poly[2]];
  };
  const ok = (poly: P[]) => {
    for (const r of roadsLines) if (poly.some((p) => distToLine(p, r.line) < r.hw + 1.5)) return false;
    if (poly.some((p) => Math.hypot(p[0] - bulbC[0], p[1] - bulbC[1]) < court.endRadiusM! + 1.5)) return false;
    if (lots.some((l) => overlapConvex(l.polygon, poly))) return false;
    if (amenities.some((a) => overlapConvex(a.polygon, poly))) return false;
    return true;
  };

  // park on the south side of the avenue, opposite the court entrance
  const parkS0 = jS - 34, parkS1 = jS + 30, parkNear = avenue.widthM / 2 + SIDEWALK, parkDepth = 34;
  const front: P[] = [], back: P[] = [];
  for (let s = parkS0; s <= parkS1; s += 4) {
    const q = av.at(s), n = mul(q.n, -1);
    front.push(add(q.p, mul(n, parkNear)));
    back.unshift(add(q.p, mul(n, parkNear + parkDepth)));
  }
  amenities.push({ type: "park", name: "Sunrise Park", polygon: [...front, ...back].map(r2) });
  // the park is concave along its curved edge; test overlap against its bounding quad
  const parkQuad = [front[0], front[front.length - 1], back[0], back[back.length - 1]];

  // street lots along both sides of the avenue
  const FRONT = 16.5, DEPTH = 26;
  for (const side of [1, -1] as const) {
    const block = side === 1 ? "Block A" : "Block B";
    for (let s = 8; s + FRONT < av.length - 6; s += FRONT) {
      const mid = s + FRONT / 2;
      if (side === 1 && Math.abs(mid - jS) < FRONT * 1.3) continue; // court entrance
      if (side === -1 && mid > parkS0 - 6 && mid < parkS1 + 6) continue; // park frontage
      const poly = cut(av, side, s, s + FRONT, avenue.widthM / 2 + SIDEWALK, DEPTH);
      if (overlapConvex(parkQuad, poly) || !ok(poly)) continue;
      const nearPark = side === -1 && (Math.abs(mid - parkS0) < FRONT * 1.6 || Math.abs(mid - parkS1) < FRONT * 1.6);
      const nearCourt = side === 1 && Math.abs(mid - jS) < FRONT * 2.4;
      lots.push({ block, polygon: poly.map(r2), kind: "street", notes: nearPark ? "Next to Sunrise Park." : nearCourt ? "Corner lot at the Ridge Court entrance." : null });
    }
  }

  // court lots: both sides of the straight run, then wedges around the turning circle
  const CF = 15, CD = 24, cNear = court.widthM / 2 + SIDEWALK;
  for (const side of [1, -1] as const) {
    for (let s = avenue.widthM / 2 + SIDEWALK + DEPTH + 2; s + CF < ct.length - court.endRadiusM! - 8; s += CF) {
      const poly = cut(ct, side, s, s + CF, cNear, CD);
      if (ok(poly)) lots.push({ block: "Block C", polygon: poly.map(r2), kind: "court", notes: null });
    }
  }
  const end = ct.at(ct.length);
  const theta = Math.atan2(end.t[1], end.t[0]);
  const rin = court.endRadiusM! + SIDEWALK, rout = rin + 25, step = 15 / rin;
  for (let a = theta - 1.95; a + step <= theta + 1.95 + 1e-6; a += step) {
    const g = GAP / 2 / rin;
    const u0: P = [Math.cos(a + g), Math.sin(a + g)], u1: P = [Math.cos(a + step - g), Math.sin(a + step - g)];
    const poly: P[] = [add(bulbC, mul(u0, rin)), add(bulbC, mul(u1, rin)), add(bulbC, mul(u1, rout)), add(bulbC, mul(u0, rout))];
    if (ok(poly)) lots.push({ block: "Block C", polygon: poly.map(r2), kind: "bulb", notes: "Cul-de-sac lot at the quiet end of Ridge Court." });
  }

  // number lots west to east (and along the court), mark the ends of each run as corners
  const order = (l: LotDef) => {
    const cx = l.polygon.reduce((t, p) => t + p[0], 0) / 4, cz = l.polygon.reduce((t, p) => t + p[1], 0) / 4;
    return l.block === "Block C" ? -cz : cx;
  };
  const byBlock = new Map<string, LotDef[]>();
  for (const l of lots) byBlock.set(l.block, [...(byBlock.get(l.block) ?? []), l]);
  for (const list of byBlock.values()) {
    list.sort((a, b) => order(a) - order(b));
    const street = list.filter((l) => l.kind === "street");
    if (street.length) for (const l of [street[0], street[street.length - 1]]) l.notes ??= "Corner lot.";
  }

  return { roads: [avenue, { ...court, points: court.points.map(r2) }], lots: byBlock, amenities };
}

/**
 * Finished pad level of a lot on the demo hillside, in metres: the land climbs gently from the avenue's north
 * side up toward the end of Ridge Court, and every lot is graded flat to the nearest quarter metre.
 */
export function padElevation(p: P[]) {
  const x = p.reduce((s, q) => s + q[0], 0) / p.length, z = p.reduce((s, q) => s + q[1], 0) / p.length;
  const e = Math.max(0, (20 - z) * 0.08) + (x + 140) * 0.016;
  return Math.round(e * 4) / 4;
}

export function shoelace(p: P[]) {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, z1] = p[i], [x2, z2] = p[(i + 1) % p.length];
    s += x1 * z2 - x2 * z1;
  }
  return Math.abs(s) / 2;
}
