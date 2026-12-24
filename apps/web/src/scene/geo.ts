import type { Project, Road } from "../api";

export type P = [number, number];

/** Uniform Catmull-Rom through the control points, resampled to ~step m (same curve the seed cuts lots along). */
export function smoothLine(ctrl: number[][], step = 1): P[] {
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
  const last = ctrl[ctrl.length - 1];
  pts.push([last[0], last[1]]);
  return pts;
}

/** A road as the scene draws it: the project's own road, with the stretch that joins it to the city streets baked in. */
export interface SceneRoad extends Road { line?: P[]; /** index range of `line` that is the project's own road */ own?: [number, number] }

/** Centre line of a road at about 1 m steps. */
export const lineOf = (r: SceneRoad): P[] => r.line ?? smoothLine(r.points, 1);

/** Unit normals (left-hand) along a polyline, averaged over a small window so ribbons do not kink. */
export function normals(line: P[]): P[] {
  return line.map((_, i) => {
    const a = line[Math.max(0, i - 2)], b = line[Math.min(line.length - 1, i + 2)];
    const tx = b[0] - a[0], tz = b[1] - a[1], l = Math.hypot(tx, tz) || 1;
    return [-tz / l, tx / l];
  });
}

export function pointInPoly(x: number, z: number, poly: number[][]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi || 1e-9) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Occupancy grid (1 m cells) of everything built on the pad: lots, roads with sidewalks, turning circles.
 * Grass and trees ask it where they may not grow.
 */
export function makeBuiltMask(project: Omit<Project, "roads"> & { roads?: SceneRoad[] }) {
  const lots = project.blocks.flatMap((b) => b.lots);
  const pts = lots.flatMap((l) => l.polygon);
  const M = 70;
  const x0 = Math.floor(Math.min(...pts.map((p) => p[0])) - M), z0 = Math.floor(Math.min(...pts.map((p) => p[1])) - M);
  const W = Math.ceil(Math.max(...pts.map((p) => p[0])) + M) - x0, H = Math.ceil(Math.max(...pts.map((p) => p[1])) + M) - z0;
  const grid = new Uint8Array(W * H);
  const mark = (cx: number, cz: number, r: number) => {
    for (let z = Math.floor(cz - r); z <= Math.ceil(cz + r); z++)
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        if (x < x0 || z < z0 || x >= x0 + W || z >= z0 + H) continue;
        if ((x + 0.5 - cx) ** 2 + (z + 0.5 - cz) ** 2 <= r * r) grid[(z - z0) * W + (x - x0)] = 1;
      }
  };
  for (const r of project.roads ?? []) {
    const line = lineOf(r);
    for (const p of line) mark(p[0], p[1], r.widthM / 2 + 3.2);
    if (r.endRadiusM) mark(line[line.length - 1][0], line[line.length - 1][1], r.endRadiusM + 3.2);
  }
  if (!project.roads?.length) {
    // older grid projects: roads are drawn as a band around each block
    for (const b of project.blocks) {
      const p = b.lots.flatMap((l) => l.polygon);
      if (!p.length) continue;
      const bx0 = Math.min(...p.map((q) => q[0])) - 7, bx1 = Math.max(...p.map((q) => q[0])) + 7;
      const bz0 = Math.min(...p.map((q) => q[1])) - 7, bz1 = Math.max(...p.map((q) => q[1])) + 7;
      for (let z = Math.floor(bz0); z < bz1; z++) for (let x = Math.floor(bx0); x < bx1; x++) if (x >= x0 && z >= z0 && x < x0 + W && z < z0 + H) grid[(z - z0) * W + (x - x0)] = 1;
    }
  }
  for (const l of lots) {
    const xs = l.polygon.map((p) => p[0]), zs = l.polygon.map((p) => p[1]);
    for (let z = Math.floor(Math.min(...zs)) - 1; z <= Math.ceil(Math.max(...zs)) + 1; z++)
      for (let x = Math.floor(Math.min(...xs)) - 1; x <= Math.ceil(Math.max(...xs)) + 1; x++)
        if (x >= x0 && z >= z0 && x < x0 + W && z < z0 + H && pointInPoly(x + 0.5, z + 0.5, l.polygon)) grid[(z - z0) * W + (x - x0)] = 1;
  }
  // grow lots by one cell so blades do not poke through the tile edges
  const grown = grid.slice();
  for (let z = 1; z < H - 1; z++) for (let x = 1; x < W - 1; x++) if (grid[z * W + x]) { grown[z * W + x - 1] = grown[z * W + x + 1] = grown[(z - 1) * W + x] = grown[(z + 1) * W + x] = 1; }
  return (x: number, z: number) => {
    const gx = Math.floor(x) - x0, gz = Math.floor(z) - z0;
    return gx >= 0 && gz >= 0 && gx < W && gz < H && grown[gz * W + gx] === 1;
  };
}
export type BuiltMask = ReturnType<typeof makeBuiltMask>;

/** Vertex average of a polygon. Good enough as a centre for the convex lots this app draws. */
export function centroid(poly: number[][]): [number, number] {
  const n = poly.length;
  return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n];
}

export function polyRadius(poly: number[][]) {
  const xs = poly.map((p) => p[0]), zs = poly.map((p) => p[1]);
  return Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) / 2;
}

/** Distance from a point to the segment a-b. */
export function distToSegment(x: number, z: number, a: number[], b: number[]) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1e-9)));
  return Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t));
}

/** Distance from a point to the nearest edge of a polygon. */
export function distToEdges(x: number, z: number, poly: number[][]) {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) d = Math.min(d, distToSegment(x, z, poly[i], poly[(i + 1) % poly.length]));
  return d;
}

/** Which way a house on this lot faces: toward the middle of the frontage (the first polygon edge). Radians about +y, 0 = +z. */
export function lotFacing(poly: number[][]) {
  const [a, b] = poly;
  const [cx, cz] = centroid(poly);
  return Math.atan2((a[0] + b[0]) / 2 - cx, (a[1] + b[1]) / 2 - cz);
}
