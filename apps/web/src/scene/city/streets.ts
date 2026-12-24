// The street network: a grid with wide and narrow streets that bends a little with the land in the suburbs, runs
// straight downtown, stops at the waterfront road, and leaves one large block free for the subdivision.
import { fbm, rng, smooth } from "../ground";
import { normals, smoothLine, type P, type SceneRoad } from "../geo";
import type { Road } from "../../api";
import { COL, ROW, boulevardU, makeCoast, makeDensity, type CityFrame } from "./frame";

export type StreetKind = "local" | "avenue" | "boulevard" | "shore" | "bridge";
export interface Street {
  id: number; kind: StreetKind; pts: P[];
  /** half the width of the carriageway */
  half: number;
  /** 0 runs across the view (along u), 1 runs toward the bay (along v) */
  axis: 0 | 1;
  /** deck height above the ground, for the bridge */
  deck?: number[];
}

export const HALF: Record<StreetKind, number> = { local: 4, avenue: 6.6, boulevard: 11.5, shore: 6.6, bridge: 6.4 };

/** Carries every open road end of the subdivision on to the city street around its block. */
export function joinRoads(roads: Road[], f: CityFrame): SceneRoad[] {
  const lines = roads.map((r) => smoothLine(r.points, 1));
  return roads.map((r, i) => {
    const own = lines[i];
    const touches = (p: P) => lines.some((l, k) => k !== i && l.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < roads[k].widthM / 2 + r.widthM / 2 + 2));
    const grow = (end: P, back: P): P[] => {
      if (touches(end)) return [];
      const [eu, ev] = f.toUV(end[0], end[1]), [bu, bv] = f.toUV(back[0], back[1]);
      const l = Math.hypot(eu - bu, ev - bv) || 1, tu = (eu - bu) / l, tv = (ev - bv) / l;
      // which side of the block the road heads for
      const tU = tu > 1e-3 ? (f.hu - eu) / tu : tu < -1e-3 ? (-f.hu - eu) / tu : 1e9;
      const tV = tv > 1e-3 ? (f.hv - ev) / tv : tv < -1e-3 ? (-f.hv - ev) / tv : 1e9;
      const D = Math.min(tU, tV);
      if (!(D > 4 && D < 400)) return [];
      // a gentle curve that meets the street square on
      const cu = eu + tu * D * 0.55, cv = ev + tv * D * 0.55;
      const hu = tU < tV ? Math.sign(tu) * f.hu : cu, hv = tU < tV ? cv : Math.sign(tv) * f.hv;
      const n = Math.max(6, Math.round(D)), out: P[] = [];
      for (let k = 1; k <= n; k++) {
        const t = k / n, a = (1 - t) * (1 - t), b = 2 * t * (1 - t), c = t * t;
        out.push(f.toXZ(a * eu + b * cu + c * hu, a * ev + b * cv + c * hv));
      }
      return out;
    };
    const head = grow(own[0], own[Math.min(3, own.length - 1)]).reverse();
    const tail = r.endRadiusM ? [] : grow(own[own.length - 1], own[Math.max(0, own.length - 4)]);
    return { ...r, line: [...head, ...own, ...tail], own: [head.length, head.length + own.length - 1] };
  });
}

export function makeStreets(f: CityFrame) {
  const coast = makeCoast(f), density = makeDensity(f);
  const inBlock = (u: number, v: number, m = 0) => Math.abs(u) < f.hu - m && Math.abs(v) < f.hv - m;
  // suburbs bend: every street follows the same soft drift, so corners still meet
  const warp = (u: number, v: number): [number, number] => {
    const out = Math.max(Math.abs(u) - f.hu, Math.abs(v) - f.hv);
    const k = smooth(10, 220, out) * (1 - smooth(0.02, 0.25, density(u, v))) * 34;
    if (k < 0.01) return [u, v];
    return [u + (fbm(u * 0.0035 + 1.7, v * 0.0035 + 9.2, 2) - 0.5) * 2 * k, v + (fbm(u * 0.0035 - 4.1, v * 0.0035 + 3.3, 2) - 0.5) * 2 * k];
  };
  const right = (v: number) => f.hu + 610 + (fbm(v * 0.006, 1.3, 2) - 0.5) * 420;
  const back = (u: number) => -f.hv - 380 + (fbm(u * 0.006, 8.1, 2) - 0.5) * 300;
  const open = (u: number, v: number) => coast(u, v) > 58 && !inBlock(u, v, 0.5) && u < right(v) && v > back(u);

  const streets: Street[] = [];
  const add = (pts: P[], kind: StreetKind, axis: 0 | 1) => {
    if (pts.length < 3) return;
    streets.push({ id: streets.length, kind, pts: pts.map(([u, v]) => f.toXZ(...warp(u, v))), half: HALF[kind], axis });
  };
  const trace = (at: (t: number) => P, t0: number, t1: number, kind: StreetKind, axis: 0 | 1, extra?: (u: number, v: number) => boolean) => {
    let run: P[] = [];
    for (let t = t0; t <= t1 + 0.01; t += 12.5) {
      const p = at(t);
      if (open(p[0], p[1]) && (!extra || extra(p[0], p[1]))) run.push(p);
      else { add(run, kind, axis); run = []; }
    }
    add(run, kind, axis);
  };

  const bu = boulevardU(f);
  const cols: number[] = [], rows: number[] = [];
  for (let u = -f.hu - COL * 6; u <= f.hu + COL * 8; u += COL) cols.push(u);
  for (let v = -f.hv - ROW * 8; v <= f.hv + ROW * 26; v += ROW) rows.push(v);
  // the avenue across downtown
  const mainRow = rows.reduce((a, b) => (Math.abs(b - f.core.v) < Math.abs(a - f.core.v) ? b : a));
  for (const u of cols) {
    const kind: StreetKind = Math.abs(u - bu) < 1 ? "boulevard" : Math.abs(u) === f.hu ? "avenue" : "local";
    trace((t) => [u, t], -f.hv - 750, f.hv + 2000, kind, 1);
  }
  rows.forEach((v, j) => {
    const edge = Math.abs(v) === f.hv;
    // here and there a cross street is left out, so the suburbs are not a perfect chessboard
    const gap = (u: number, w: number) => edge || v === mainRow || density(u, w) > 0.1 || fbm(Math.floor(u / COL) * 0.7 + 3, j * 0.9, 2) > 0.36;
    trace((t) => [t, v], -f.hu - 700, f.hu + 1000, edge || v === mainRow ? "avenue" : "local", 0, gap);
  });

  // the road along the water, found by walking out from the middle of the city until the shore is 46 m away
  const oc: P = [-60, f.hv + 330];
  let shore: P[] = [];
  for (let a = 208; a >= 26; a -= 3) {
    const c = Math.cos((a * Math.PI) / 180), s = Math.sin((a * Math.PI) / 180);
    let r = 150;
    while (r < 2600 && coast(oc[0] + c * r, oc[1] + s * r) > 46) r += 8;
    const p: P = [oc[0] + c * r, oc[1] + s * r];
    if (r < 2600 && p[0] < right(p[1]) && p[1] > back(p[0])) shore.push(p);
  }
  for (let n = 0; n < 4; n++) shore = shore.map((p, i) => (i && i < shore.length - 1 ? [(shore[i - 1][0] + p[0] * 2 + shore[i + 1][0]) / 4, (shore[i - 1][1] + p[1] * 2 + shore[i + 1][1]) / 4] : p));
  if (shore.length > 4) streets.push({ id: streets.length, kind: "shore", pts: smoothLine(shore, 12).map(([u, v]) => f.toXZ(u, v)), half: HALF.shore, axis: 0 });

  // the bridge from the headland to the island across the bay
  const b0: P = [f.hu + 470, f.hv + 1500], b1: P = [-f.hu - 940, f.hv + 1640];
  const L = Math.hypot(b1[0] - b0[0], b1[1] - b0[1]), pts: P[] = [], deck: number[] = [];
  for (let s = 0; s <= L; s += 16) {
    const t = s / L;
    pts.push(f.toXZ(b0[0] + (b1[0] - b0[0]) * t, b0[1] + (b1[1] - b0[1]) * t));
    deck.push(7 + 27 * smooth(0, 0.24, t) * smooth(1, 0.76, t));
  }
  const bridge: Street = { id: streets.length, kind: "bridge", pts, half: HALF.bridge, axis: 0, deck };
  streets.push(bridge);

  return { streets, warp, cols, rows, open, coast, density, bridge, boulevard: bu, mainRow };
}
export type StreetPlan = ReturnType<typeof makeStreets>;

/** Points along a street every `step` metres with the direction of travel and the normal to the left. */
export function walkStreet(s: Street, step: number, start = step / 2) {
  const out: { x: number; z: number; tx: number; tz: number; nx: number; nz: number; d: number }[] = [];
  let next = start, run = 0;
  for (let i = 1; i < s.pts.length; i++) {
    const a = s.pts[i - 1], b = s.pts[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!len) continue;
    const tx = (b[0] - a[0]) / len, tz = (b[1] - a[1]) / len;
    while (next <= run + len) {
      const t = next - run;
      out.push({ x: a[0] + tx * t, z: a[1] + tz * t, tx, tz, nx: -tz, nz: tx, d: next });
      next += step;
    }
    run += len;
  }
  return out;
}
export { normals, rng };
