// The city's own compass. Everything around the site is laid out in (u, v): v points the way the opening shot
// looks (toward downtown and the bay), u to the right. The site sits at the origin inside one big city block,
// so a larger subdivision simply pushes the city further out.
import type { SiteBounds } from "../ground";
import { fbm, smooth } from "../ground";

export const COL = 128; // distance between streets that run toward the bay
export const ROW = 75; // distance between cross streets
const BELT = 60; // room between the lots and the first city street: greenbelt plus one row of neighbours

export interface CityFrame {
  cx: number; cz: number;
  /** true when the site is wider (x) than deep (z): the opening shot looks along -z */
  wide: boolean;
  /** half size of the city block the site sits in, along u and v */
  hu: number; hv: number;
  toUV(x: number, z: number): [number, number];
  toXZ(u: number, v: number): [number, number];
  /** centre of downtown and the radius of its core */
  core: { u: number; v: number; r: number };
}

export function makeFrame(b: SiteBounds): CityFrame {
  const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
  const wide = b.maxX - b.minX >= b.maxZ - b.minZ;
  const su = (wide ? b.maxX - b.minX : b.maxZ - b.minZ) / 2, sv = (wide ? b.maxZ - b.minZ : b.maxX - b.minX) / 2;
  // whole numbers of blocks, so the streets around the site line up with the grid beyond it
  const hu = (Math.max(3, Math.ceil(((su + BELT) * 2) / COL)) * COL) / 2;
  const hv = (Math.max(4, Math.ceil(((sv + BELT) * 2) / ROW)) * ROW) / 2;
  return {
    cx, cz, wide, hu, hv,
    toUV: wide ? (x, z) => [x - cx, cz - z] : (x, z) => [cz - z, cx - x],
    toXZ: wide ? (u, v) => [cx + u, cz - v] : (u, v) => [cx - v, cz - u],
    core: { u: -hu - 150, v: hv + 820, r: 250 },
  };
}

/** Smooth minimum: like min, but the corner where the two meet is rounded over a distance k. */
export const smin = (a: number, b: number, k: number) => {
  const h = Math.max(0, Math.min(1, 0.5 + (0.5 * (b - a)) / k));
  return b + (a - b) * h - k * h * (1 - h);
};

/** Where the land ends: metres inland of the shore (negative at sea). A front coast with a headland on the right, and a west coast. */
export function makeCoast(f: CityFrame) {
  const near = (u: number, v: number) => {
    const n1 = (fbm(u * 0.0042 + 3.3, 7.7, 3) - 0.5) * 120, n2 = (fbm(v * 0.0042 - 9.1, 2.2, 3) - 0.5) * 130;
    const front = f.hv + 1150 + smooth(f.hu + 60, f.hu + 420, u) * 620 - smooth(f.hu + 700, f.hu + 1500, u) * 300 + n1;
    const left = -(f.hu + 455 + n2 + Math.max(0, -v - f.hv - 100) * 0.55);
    return smin(front - v, u - left, 210);
  };
  // across the bay: an island where the bridge lands, small islets, and the far shore
  const isle = (u: number, v: number, iu: number, iv: number, ru: number, rv: number) => {
    const n = (fbm(u * 0.006 + iu, v * 0.006 - iv, 3) - 0.5) * 0.7;
    return (1 + n - Math.hypot((u - iu) / ru, (v - iv) / rv)) * Math.min(ru, rv);
  };
  return (u: number, v: number) => {
    let d = near(u, v);
    const r = Math.hypot(u, v);
    if (d > 60 && r < 2900) return d;
    d = Math.max(d, isle(u, v, -f.hu - 1190, f.hv + 1660, 380, 260));
    d = Math.max(d, isle(u, v, -f.hu - 620, f.hv + 2650, 210, 120), isle(u, v, -f.hu - 1500, f.hv + 380, 170, 230));
    if (r > 2900) d = Math.max(d, r - 3900 - (fbm(u * 0.0011 + 4, v * 0.0011 + 1, 3) - 0.5) * 900);
    return d;
  };
}

/** 1 in the middle of downtown, 0 where the suburbs begin. The boulevard carries some of it toward the site. */
export function makeDensity(f: CityFrame) {
  const { u: cu, v: cv, r } = f.core;
  return (u: number, v: number) => {
    const d = Math.hypot(u - cu, (v - cv) * 0.9);
    const core = 1 - smooth(r * 0.55, r * 1.95, d);
    const spine = (1 - smooth(40, 210, Math.abs(u - boulevardU(f)))) * smooth(f.hv + 150, f.hv + 420, v) * 0.34;
    return Math.max(core, spine);
  };
}

/** The wide palm-lined street from the site to the bay: the grid column just left of the middle. */
export const boulevardU = (f: CityFrame) => -f.hu + COL * Math.floor(f.hu / COL);
