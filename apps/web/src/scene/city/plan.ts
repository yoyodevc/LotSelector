// What stands in the city: towers, mid-rise blocks, a few hundred neighbour houses with their gardens, parks,
// street trees and woods. Pure data, the same for every visitor, worked out once from the site plan.
import type { Ground } from "../ground";
import { fbm, makeRoadDistance, pondOf, rng, smooth } from "../ground";
import type { Amenity } from "../../api";
import { pointInPoly, smoothLine, type P, type SceneRoad } from "../geo";
import { COL, ROW } from "./frame";
import { HALF, makeStreets, walkStreet, type Street, type StreetPlan } from "./streets";
import { drawShade, makeRoadField, makeWoods, paintCanvas, type MapRect } from "./landmap";

/** A block of building: a box, prism or cylinder with a facade drawn by the shader. */
export interface Mass {
  x: number; y: number; z: number; w: number; h: number; d: number; rot: number;
  style: number; seed: number; color: [number, number, number];
  shape: 0 | 1 | 2; // box, chamfered box, cylinder
  taper: number; twist: number;
}
export const STYLE = { glass: 0, ribbon: 1, flats: 2, plain: 3, shops: 4, fins: 5 } as const;

export interface HouseSpot { x: number; y: number; z: number; rot: number; variant: number; wall: number; roof: number; seed: number; near: boolean }
export type Kind = "rain" | "broad" | "flame" | "palm" | "shrub";
export interface Tree { x: number; y: number; z: number; s: number; kind: Kind; tint: number; near: boolean }
export interface Parked { x: number; y: number; z: number; rot: number; kind: number; color: number }
export interface Slab { x: number; y: number; z: number; w: number; d: number; rot: number }
export interface Beacon { x: number; y: number; z: number }

export interface CityPlan {
  net: StreetPlan;
  rect: MapRect; nearRect: MapRect;
  masses: Mass[]; slabs: Slab[]; houses: HouseSpot[]; trees: Tree[]; parked: Parked[]; beacons: Beacon[];
  paintFar: ReturnType<typeof paintCanvas>; paintNear: ReturnType<typeof paintCanvas>;
  field: ReturnType<typeof makeRoadField>;
  woods: (x: number, z: number) => number;
}

export const WALLS = ["#efe7d8", "#e6dccb", "#f3f0ea", "#d9d4c8", "#e9d9bf", "#cfd6d8", "#dcc9b0", "#f0ead9", "#c9cfc4", "#e4c8ae"];
export const ROOFS = ["#6f4337", "#7f5243", "#4d5156", "#5a453c", "#444e50", "#86604c", "#6e706e", "#3a4e49", "#7c6e60", "#8a4c3a"];
const CONCRETE: [number, number, number][] = [[0.78, 0.76, 0.72], [0.86, 0.84, 0.8], [0.66, 0.65, 0.63], [0.8, 0.72, 0.62], [0.72, 0.62, 0.54], [0.9, 0.9, 0.88], [0.58, 0.62, 0.66]];
const GLASS: [number, number, number][] = [[0.3, 0.42, 0.5], [0.22, 0.34, 0.42], [0.36, 0.46, 0.48], [0.26, 0.38, 0.4], [0.42, 0.46, 0.5], [0.2, 0.28, 0.36]];

export function planCity(g: Ground, roads: SceneRoad[], amenities: Amenity[], detail: number): CityPlan {
  const light = detail < 2, tiny = detail === 0;
  const f = g.frame, net = makeStreets(f);
  const { hu, hv, core } = f, coast = net.coast, density = net.density;
  const mid = f.toXZ(40, 480), half = Math.max(1420, hu + 1230, hv + 1270);
  const rect: MapRect = { x0: mid[0] - half, z0: mid[1] - half, size: half * 2 };
  const nh = Math.max(hu, hv) + 130;
  const nearRect: MapRect = { x0: f.cx - nh, z0: f.cz - nh, size: nh * 2 };
  const field = makeRoadField(net.streets, roads, rect, light ? 1024 : 2048);
  const woods = makeWoods(g);
  const paintFar = paintCanvas(rect, tiny ? 768 : light ? 1024 : 2048), paintNear = paintCanvas(nearRect, light ? 1024 : 2048);
  const both = [paintFar.g, paintNear.g];
  const r = rng(20261);
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length) % a.length];
  const Y = g.heightAt;

  const masses: Mass[] = [], slabs: Slab[] = [], houses: HouseSpot[] = [], trees: Tree[] = [], parked: Parked[] = [], beacons: Beacon[] = [];
  /** The painted maps a spot shows up in: the sharp one near the site, the wide one beyond. */
  const near2 = (q: { x: number; z: number }) => (Math.max(Math.abs(q.x - f.cx), Math.abs(q.z - f.cz)) < nh - 12 ? [paintNear.g] : [paintFar.g]);
  const nearSite = (x: number, z: number) => { const [u, v] = f.toUV(x, z); return Math.max(Math.abs(u) - hu, Math.abs(v) - hv); };
  const tree = (x: number, z: number, kind: Kind, s: number) => trees.push({ x, y: Y(x, z) - 0.15, z, s, kind: kind === "flame" && r() < 0.62 ? "rain" : kind, tint: r(), near: !tiny && g.outside(x, z) < (light ? 24 : 46) });

  /** Footprint in frame metres to a mass in the world. */
  const mass = (u: number, v: number, wu: number, dv: number, y: number, h: number, style: number, color: [number, number, number], o: Partial<Mass> = {}) => {
    const [x, z] = f.toXZ(u, v);
    const m: Mass = { x, y, z, w: f.wide ? wu : dv, d: f.wide ? dv : wu, h, rot: 0, style, seed: r(), color, shape: 0, taper: 1, twist: 0, ...o };
    masses.push(m);
    return m;
  };
  const paint = (u: number, v: number, wu: number, dv: number, fill: string) => {
    const [x, z] = f.toXZ(u, v), w = f.wide ? wu : dv, d = f.wide ? dv : wu;
    for (const c of both) {
      c.fillStyle = fill;
      c.fillRect(x - w / 2, z - d / 2, w, d);
    }
  };

  // ---------- blocks ----------
  type Use = "city" | "park" | "school" | "homes";
  const use = new Map<string, Use>();
  const cellOf = (u: number, v: number) => `${Math.floor((u + hu) / COL)},${Math.floor((v + hv) / ROW)}`;
  const heroes: { u: number; v: number; d: number }[] = [];
  const cells: { u: number; v: number; rho: number; key: string }[] = [];
  for (let i = 0; i < net.cols.length - 1; i++) for (let j = 0; j < net.rows.length - 1; j++) {
    const u = net.cols[i] + COL / 2, v = net.rows[j] + ROW / 2;
    if (Math.abs(u) < hu && Math.abs(v) < hv) continue;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([a, b]) => coast(u + (a * COL) / 2, v + (b * ROW) / 2) > 66 && (net.open(u + (a * COL) / 2.05, v + (b * ROW) / 2.05)));
    if (!corners) continue;
    const rho = density(u, v), key = cellOf(u, v);
    const h = fbm(i * 1.31 + 0.7, j * 1.77 + 4.2, 2);
    use.set(key, rho > 0.1 ? "city" : h > 0.655 ? "park" : h < 0.3 ? "school" : "homes");
    cells.push({ u, v, rho, key });
    if (rho > 0.6) heroes.push({ u, v, d: Math.hypot(u - core.u - 40, v - core.v) });
  }
  heroes.sort((a, b) => a.d - b.d);
  const hero = new Map(heroes.slice(0, 4).map((h, i) => [`${h.u},${h.v}`, i]));

  const rooftop = (u: number, v: number, wu: number, dv: number, y: number, tall: boolean) => {
    if (tiny) return;
    const grey: [number, number, number] = [0.55, 0.55, 0.54];
    mass(u + (r() - 0.5) * wu * 0.3, v + (r() - 0.5) * dv * 0.2, wu * (0.3 + r() * 0.2), dv * (0.3 + r() * 0.25), y, 3 + r() * 3, STYLE.plain, grey);
    if (!light || tall) for (let k = 0; k < 2 + r() * 3; k++) mass(u + (r() - 0.5) * wu * 0.75, v + (r() - 0.5) * dv * 0.75, 1.6 + r() * 2.4, 1.6 + r() * 2, y, 1.2 + r() * 1.4, STYLE.plain, grey);
  };
  const balconies = (m: Mass, floor: number, from: number, out = 1.3) => {
    if (tiny) return;
    for (let y = m.y + from; y < m.y + m.h - 2; y += floor) slabs.push({ x: m.x, y, z: m.z, w: m.w + out * 2, d: m.d + out * 2, rot: m.rot });
  };

  for (const c of cells) {
    if (use.get(c.key) !== "city") continue;
    const { u, v, rho } = c;
    const W = COL - 2 * (HALF.local + 4.5) - (Math.abs(u - net.boulevard) < COL * 0.6 ? 8 : 0), D = ROW - 2 * (HALF.local + 4.2);
    const uu = u + (Math.abs(u - net.boulevard) < COL * 0.6 ? Math.sign(u - net.boulevard) * 4 : 0);
    const [cx, cz] = f.toXZ(uu, v);
    const ground = Math.min(Y(cx, cz), Y(...f.toXZ(uu - W / 2, v)), Y(...f.toXZ(uu + W / 2, v)), Y(...f.toXZ(uu, v - D / 2)), Y(...f.toXZ(uu, v + D / 2))) - 0.4;
    paint(uu, v, W + 4, D + 4, rho > 0.4 ? "#a9a79f" : "#b3aea0");
    const hi = hero.get(`${u},${v}`);
    if (hi != null) {
      // the four towers that give the skyline its shape
      paint(uu, v, W - 6, D - 6, "#c3beb1");
      const y = ground;
      if (hi === 0) {
        mass(uu, v, 74, 48, y, 16, STYLE.shops, CONCRETE[5]);
        const h = 262;
        mass(uu, v, 40, 40, y + 14, h, STYLE.glass, GLASS[0], { shape: 1, taper: 0.52, twist: 1.35 });
        mass(uu, v, 3, 3, y + 14 + h, 34, STYLE.plain, [0.8, 0.82, 0.84], { shape: 2, taper: 0.2 });
        beacons.push({ x: cx, y: y + 14 + h + 34, z: cz });
      } else if (hi === 1) {
        mass(uu, v, 80, 46, y, 14, STYLE.shops, CONCRETE[1]);
        mass(uu - 17, v, 30, 34, y + 12, 206, STYLE.fins, GLASS[5], { taper: 0.86 });
        mass(uu + 17, v, 30, 34, y + 12, 178, STYLE.fins, GLASS[5], { taper: 0.86 });
        mass(uu, v, 14, 12, y + 118, 10, STYLE.glass, GLASS[2]);
        beacons.push({ x: f.toXZ(uu - 17, v)[0], y: y + 219, z: f.toXZ(uu - 17, v)[1] });
      } else if (hi === 2) {
        mass(uu, v, 70, 48, y, 13, STYLE.shops, CONCRETE[2]);
        mass(uu, v, 38, 38, y + 12, 186, STYLE.glass, GLASS[2], { shape: 2, taper: 0.8 });
        mass(uu, v, 24, 24, y + 198, 12, STYLE.plain, CONCRETE[5], { shape: 2 });
        beacons.push({ x: cx, y: y + 211, z: cz });
      } else {
        mass(uu, v, 76, 50, y, 15, STYLE.shops, CONCRETE[3]);
        for (const [k, w, h] of [[0, 44, 96], [1, 34, 142], [2, 24, 176]] as const) mass(uu + k * 1.5, v, w, w * 0.86, y + 13, h, STYLE.ribbon, CONCRETE[1]);
        mass(uu + 3, v, 2, 2, y + 189, 26, STYLE.plain, [0.8, 0.8, 0.8], { shape: 2, taper: 0.3 });
        beacons.push({ x: f.toXZ(uu + 3, v)[0], y: y + 215, z: f.toXZ(uu + 3, v)[1] });
      }
      for (let k = 0; k < 12; k++) tree(...f.toXZ(uu + (r() - 0.5) * W, v + (r() < 0.5 ? -1 : 1) * (D / 2 - 2)), r() < 0.5 ? "palm" : "broad", 0.7 + r() * 0.3);
      continue;
    }
    if (r() < 0.07 && rho > 0.25) {
      // a city square
      paint(uu, v, W, D, "#6d8049"); paint(uu, v, W, 4, "#cdbfa2"); paint(uu, v, 4, D, "#cdbfa2");
      for (let k = 0; k < 26; k++) { const a = (r() - 0.5) * W, b = (r() - 0.5) * D; if (Math.abs(a) > 4 && Math.abs(b) > 4) tree(...f.toXZ(uu + a, v + b), r() < 0.3 ? "flame" : "broad", 0.8 + r() * 0.5); }
      continue;
    }
    const n = rho > 0.6 ? (r() < 0.4 ? 1 : 2) : rho > 0.3 ? 2 + Math.floor(r() * 2) : 3 + Math.floor(r() * 2);
    const pw = W / n;
    for (let k = 0; k < n; k++) {
      const pu = uu - W / 2 + pw * (k + 0.5);
      if (rho > 0.38) {
        const t = smooth(0.38, 1, rho);
        const H = (46 + 150 * Math.pow(t, 1.25)) * (0.55 + 0.75 * r());
        const pod = 9 + r() * 9, tw = Math.min(pw * 0.66, 24 + r() * 14), td = Math.min(D * 0.72, 22 + r() * 14);
        mass(pu, v, pw - 5, D - 3, ground, pod, STYLE.shops, pick(CONCRETE));
        const kind = r();
        const style = kind < 0.34 ? STYLE.glass : kind < 0.52 ? STYLE.fins : kind < 0.72 ? STYLE.ribbon : STYLE.flats;
        const col = style === STYLE.glass || style === STYLE.fins ? pick(GLASS) : pick(CONCRETE);
        const su = (r() - 0.5) * (pw - tw - 8), sv = (r() - 0.5) * (D - td - 6);
        const shape = r() < 0.28 ? 1 : r() < 0.1 ? 2 : 0;
        const m = mass(pu + su, v + sv, tw, td, ground + pod - 0.5, H, style, col, { shape: shape as 0 | 1 | 2, taper: r() < 0.2 ? 0.86 : 1 });
        if (style === STYLE.flats && m.shape === 0) { m.taper = 1; balconies(m, 3.3, 3.3); }
        const top = ground + pod - 0.5 + H, k2 = m.taper;
        if (r() < 0.45) { mass(pu + su, v + sv, tw * 0.78 * k2, td * 0.78 * k2, top, 5 + r() * 9, style, col, { shape: m.shape }); }
        else rooftop(pu + su, v + sv, tw * k2 * 0.8, td * k2 * 0.8, top, true);
        if (H > 125) { const [bx, bz] = f.toXZ(pu + su, v + sv); mass(pu + su, v + sv, 0.9, 0.9, top, 18 + r() * 14, STYLE.plain, [0.75, 0.75, 0.75], { shape: 2, taper: 0.3 }); beacons.push({ x: bx, y: top + 24, z: bz }); }
      } else {
        // mid-rise: shops below, flats or offices above
        const H = 9 + (rho / 0.38) * 30 * (0.35 + 0.8 * r()), d = D * (0.6 + r() * 0.34), w = pw - 3 - r() * 4;
        if (r() < 0.09) { paint(pu, v, w, D - 4, "#6d6e6f"); for (let q = -w / 2 + 3; q < w / 2 - 2; q += 2.9) for (const s of [-1, 1]) if (r() < 0.6) { const [px, pz] = f.toXZ(pu + q, v + s * 9); parked.push({ x: px, y: Y(px, pz), z: pz, rot: f.wide ? Math.PI / 2 : 0, kind: r() < 0.7 ? 0 : 1, color: Math.floor(r() * 8) }); } continue; }
        const style = r() < 0.55 ? STYLE.flats : r() < 0.6 ? STYLE.ribbon : STYLE.shops;
        const m = mass(pu, v + (r() - 0.5) * (D - d), w, d, ground, H, style, pick(CONCRETE));
        if (style === STYLE.flats && !light) balconies(m, 3.3, 3.8, 0.9);
        const [mu, mv] = f.toUV(m.x, m.z);
        rooftop(mu, mv, w * 0.8, d * 0.8, ground + H, false);
      }
    }
  }

  // ---------- parks and schools between the homes ----------
  for (const c of cells) {
    const k = use.get(c.key);
    if (k !== "park" && k !== "school") continue;
    const [wu, wv] = net.warp(c.u, c.v), W = COL - 20, D = ROW - 18;
    if (k === "park") {
      paint(wu, wv, W, D, "#6c7f4a");
      paint(wu - W * 0.2, wv, 28, 15, "#3f7d6b"); paint(wu - W * 0.2, wv, 0.4, 15, "#f2efe4"); // a basketball court
      paint(wu + W * 0.05, wv, 3, D, "#cbbd9f"); paint(wu, wv - D * 0.36, W, 2.6, "#cbbd9f");
      for (let q = 0; q < 24; q++) { const a = (r() - 0.5) * W, b = (r() - 0.5) * D; if (Math.abs(a + W * 0.2) < 17 && Math.abs(b) < 11) continue; tree(...f.toXZ(wu + a, wv + b), r() < 0.22 ? "flame" : r() < 0.4 ? "rain" : "broad", 0.75 + r() * 0.6); }
    } else {
      paint(wu, wv, W, D, "#a5a78f"); paint(wu + W * 0.2, wv, 58, 38, "#62803f");
      paint(wu + W * 0.2, wv, 0.6, 38, "#eeeeea"); 
      const y = Math.min(Y(...f.toXZ(wu - W * 0.3, wv - D * 0.3)), Y(...f.toXZ(wu - W * 0.3, wv + D * 0.3))) - 0.3;
      mass(wu - W * 0.34, wv, 12, D * 0.86, y, 10.5, STYLE.ribbon, CONCRETE[1]);
      mass(wu - W * 0.18, wv - D * 0.34, 28, 11, y, 7.5, STYLE.ribbon, CONCRETE[1]);
      mass(wu - W * 0.34, wv, 13, D * 0.88, y + 10.5, 0.7, STYLE.plain, [0.62, 0.3, 0.22]);
      mass(wu - W * 0.18, wv - D * 0.34, 29.4, 12.4, y + 7.5, 0.6, STYLE.plain, [0.62, 0.3, 0.22]);
      for (let q = 0; q < 12; q++) tree(...f.toXZ(wu + (r() - 0.5) * W, wv + (r() < 0.5 ? -1 : 1) * D * 0.47), "broad", 0.8 + r() * 0.4);
    }
  }

  // ---------- homes along the streets ----------
  const reach = tiny ? 210 : light ? 330 : 1200;
  const taken: { x: number; z: number }[] = [];
  const grid = new Map<string, { x: number; z: number }[]>();
  const clash = (x: number, z: number, d: number) => {
    const i = Math.floor(x / 20), j = Math.floor(z / 20);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const q of grid.get(`${i + a},${j + b}`) ?? []) if (Math.hypot(q.x - x, q.z - z) < d) return true;
    return false;
  };
  const claim = (x: number, z: number) => { const k = `${Math.floor(x / 20)},${Math.floor(z / 20)}`; if (!grid.has(k)) grid.set(k, []); grid.get(k)!.push({ x, z }); taken.push({ x, z }); };
  const local = net.streets.filter((s) => s.kind === "local" || s.kind === "avenue").sort((a, b) => a.axis - b.axis || (b.kind === "avenue" ? 1 : 0) - (a.kind === "avenue" ? 1 : 0));
  for (const s of local) {
    for (const side of [1, -1]) {
      for (const p of walkStreet(s, 17.5, 12 + r() * 3)) {
        const off = s.half + 4 + 5.5 + 5.2 + (r() - 0.5) * 1.6;
        const x = p.x + p.nx * off * side + p.tx * (r() - 0.5) * 1.5, z = p.z + p.nz * off * side + p.tz * (r() - 0.5) * 1.5;
        const [u, v] = f.toUV(x, z), out = nearSite(x, z);
        if (out > reach && density(u, v) < 0.02) continue;
        if (density(u, v) > 0.095 || coast(u, v) < 34 || field.at(x, z) < 8.2 || g.outside(x, z) < 16) continue;
        const kind = use.get(cellOf(u, v));
        if (kind && kind !== "homes") continue;
        if (woods(x, z) > 0.55 && r() < 0.8) continue;
        // thins out toward the countryside
        const edge = Math.max(smooth(hv + 230, hv + 470, -v), smooth(hu + 430, hu + 720, u));
        if (r() < edge * 0.75 || clash(x, z, 14.2)) continue;
        claim(x, z);
        const rot = Math.atan2(-p.nx * side, -p.nz * side); // the front (+z) faces the street
        const near = out < (tiny ? 0 : light ? 40 : 110);
        const w = 5.2, sample = [[-w, -w], [w, -w], [w, w], [-w, w]].map(([a, b]) => Y(x + a, z + b));
        const y = Math.max(...sample) * 0.55 + Math.min(...sample) * 0.45;
        houses.push({ x, y, z, rot, variant: Math.floor(r() * 5), wall: Math.floor(r() * WALLS.length), roof: Math.floor(r() * ROOFS.length), seed: r(), near });
        // garden, driveway and the shade around the house, painted on the ground
        for (const c of both) {
          c.save();
          c.translate(x, z); c.rotate(-rot);
          const hue = 66 + r() * 26, sat = 18 + r() * 16, lum = 25 + r() * 11;
          c.fillStyle = `hsla(${hue},${sat}%,${lum}%,0.85)`;
          c.fillRect(-8.2, -11, 16.4, 23);
          c.fillStyle = r() < 0.6 ? "#b9b4a8" : "#a58f7c";
          const dx = 3.8;
          c.fillRect(dx - 1.7, 3, 3.4, 13.5); c.fillRect(-dx * 0.35 - 0.6, 4, 1.2, 12);
          c.restore();
          drawShade(c, x, z, rot, 17, 17, 0.42);
        }
        const at = (a: number, b: number): P => [x + Math.cos(rot) * a + Math.sin(rot) * b, z - Math.sin(rot) * a + Math.cos(rot) * b];
        if (r() < (light && !near ? 0.55 : 0.9)) tree(...at(-5 - r() * 2.4, 8 + r() * 2.5), r() < 0.2 ? "palm" : r() < 0.24 ? "flame" : "broad", 0.42 + r() * 0.36);
        if (r() < (light ? 0.4 : 0.85)) tree(...at((r() - 0.5) * 13, -9 - r() * 3), r() < 0.12 ? "palm" : r() < 0.5 ? "rain" : "broad", 0.5 + r() * 0.45);
        if (near) for (let q = 0; q < 3; q++) tree(...at((r() - 0.5) * 13, r() < 0.5 ? 6.6 : -6.6), "shrub", 0.7 + r() * 0.6);
        if (r() < 0.42 && (near || !light)) { const [px, pz] = at(3.8, 8.4 + r()); parked.push({ x: px, y: Y(px, pz), z: pz, rot, kind: r() < 0.5 ? 0 : r() < 0.8 ? 1 : 2, color: Math.floor(r() * 8) }); }
        if (r() < 0.13) {
          const [px, pz] = at(-2, -9);
          for (const c of both) { c.save(); c.translate(px, pz); c.rotate(-rot); c.fillStyle = "#d9d2c2"; c.fillRect(-4, -2.4, 8, 4.8); c.fillStyle = "#2f9fb8"; c.fillRect(-3.3, -1.7, 6.6, 3.4); c.restore(); }
        }
      }
    }
  }

  // ---------- street trees ----------
  for (const s of net.streets) {
    if (s.kind === "bridge") continue;
    const palms = s.kind === "boulevard" || s.kind === "shore";
    for (const p of walkStreet(s, palms ? 15 : 19)) {
      const [u, v] = f.toUV(p.x, p.z), rho = density(u, v), out = nearSite(p.x, p.z);
      if (light && out > (tiny ? 130 : 260) && !palms) continue;
      for (const side of [1, -1]) {
        const x = p.x + p.nx * (s.half + 2) * side, z = p.z + p.nz * (s.half + 2) * side;
        if (field.at(x, z) < 1.2 || r() < (palms ? 0.04 : rho > 0.1 ? 0.25 : 0.42)) continue;
        tree(x, z, palms ? "palm" : r() < 0.1 ? "flame" : r() < 0.08 ? "palm" : "broad", palms ? 0.85 + r() * 0.2 : 0.5 + r() * 0.35);
      }
      if (s.kind === "boulevard") { const m = f.toUV(p.x, p.z); if (Math.abs(((m[1] + hv) % ROW) - ROW / 2) < ROW / 2 - 12) tree(p.x, p.z, "palm", 0.95 + r() * 0.2); }
    }
  }

  // ---------- the waterfront: lawns with palms and shade trees between the shore road and the sea wall ----------
  for (let k = 0, made = 0; k < 30000 && made < (tiny ? 110 : light ? 260 : 900); k++) {
    const u = -hu - 560 + r() * (hu * 2 + 1500), v = -hv - 200 + r() * (hv + 1900), cd = coast(u, v);
    if (cd < 13 || cd > 62 || (cd > 40 && density(u, v) < 0.08)) continue;
    const [x, z] = f.toXZ(u, v);
    if (field.at(x, z) < 2.4 || clash(x, z, 8.5)) continue;
    if (fbm(x * 0.02 + 5, z * 0.02 + 1, 2) < 0.42 && r() < 0.8) continue;
    claim(x, z);
    const q = r();
    tree(x, z, cd < 24 || q < 0.4 ? "palm" : q < 0.55 ? "flame" : q < 0.7 ? "rain" : "broad", 0.6 + r() * 0.45);
    made++;
  }

  // empty city blocks are parks
  for (let k = 0, made = 0; k < 9000 && made < (tiny ? 70 : light ? 160 : 520); k++) {
    const u = core.u + (r() * 2 - 1) * core.r * 2.2, v = core.v + (r() * 2 - 1) * core.r * 2.2;
    if (density(u, v) < 0.1 || use.has(cellOf(u, v)) || coast(u, v) < 60) continue;
    const [x, z] = f.toXZ(u, v);
    if (field.at(x, z) < 5 || clash(x, z, 9)) continue;
    claim(x, z);
    tree(x, z, r() < 0.2 ? "flame" : r() < 0.4 ? "rain" : "broad", 0.65 + r() * 0.5);
    made++;
  }

  // ---------- greenbelt inside the site's block, and woods beyond the city ----------
  const want = tiny ? 600 : light ? 1500 : 5200;
  let made = 0;
  for (let k = 0; k < 9000 && made < (tiny ? 190 : light ? 330 : 1150); k++) {
    const u = (r() * 2 - 1) * hu, v = (r() * 2 - 1) * hv, [x, z] = f.toXZ(u, v), o = g.outside(x, z);
    if (o < 15 || field.at(x, z) < 6 || clash(x, z, 7.5)) continue;
    // groves with clearings between them, thicker toward the city
    if (fbm(x * 0.022 + 9, z * 0.022 - 4, 2) + smooth(20, 70, o) * 0.12 < 0.5) continue;
    claim(x, z);
    tree(x, z, r() < 0.16 ? "flame" : r() < 0.4 ? "rain" : r() < 0.12 ? "palm" : "broad", 0.6 + r() * 0.6);
    made++;
  }
  made = 0;
  for (let k = 0; k < 60000 && made < want; k++) {
    const a = r() * Math.PI * 2, d = hv + 120 + Math.pow(r(), 0.8) * 1500;
    const [x, z] = [f.cx + Math.cos(a) * d, f.cz + Math.sin(a) * d];
    const w = woods(x, z);
    const [u, v] = f.toUV(x, z);
    if (coast(u, v) < 26) continue;
    const loose = density(u, v) < 0.02 && field.at(x, z) > 12 && !clash(x, z, 11) ? 0.04 : 0;
    if (r() > Math.max(w, loose) || field.at(x, z) < 5 || clash(x, z, 9)) continue;
    tree(x, z, r() < 0.4 ? "rain" : r() < 0.06 ? "palm" : "broad", 0.75 + r() * 0.75);
    made++;
  }

  // a soft dark patch under every tree, so none of them floats
  for (const t of trees) if (t.kind !== "shrub") for (const c of near2(t)) drawShade(c, t.x, t.z, 0, t.s * (t.kind === "palm" ? 5 : 11), t.s * (t.kind === "palm" ? 5 : 11), t.kind === "palm" ? 0.35 : 0.5);

  // ---------- the subdivision's own parks: a mown lawn and a gravel walk that stops where it meets a footpath ----------
  const roadDist = makeRoadDistance(roads);
  for (const a of amenities) {
    const poly = a.polygon as P[], pond = pondOf(a, roads);
    const mx = poly.reduce((t, p) => t + p[0], 0) / poly.length, mz = poly.reduce((t, p) => t + p[1], 0) / poly.length;
    const ring = poly.map(([x, z]) => [mx + (x - mx) * 0.8, mz + (z - mz) * 0.74] as P);
    const walk = smoothLine([...ring, ring[0]], 1);
    for (const c of both) {
      c.save();
      c.beginPath(); poly.forEach(([x, z], i) => (i ? c.lineTo(x, z) : c.moveTo(x, z))); c.closePath();
      c.fillStyle = "rgba(104,128,66,0.85)"; c.fill();
      c.strokeStyle = "#d3c6a6"; c.lineWidth = 1.9; c.lineCap = "round"; c.lineJoin = "round";
      let on = false;
      c.beginPath();
      for (const [x, z] of walk) {
        const free = roadDist(x, z) > 0.6 && pointInPoly(x, z, poly) && !(pond && Math.hypot((x - pond.cx) / 1.15, (z - pond.cz) / 0.85) < pond.r * 1.12);
        if (free) { if (on) c.lineTo(x, z); else c.moveTo(x, z); }
        on = free;
      }
      c.stroke();
      c.restore();
    }
  }

  return { net, rect, nearRect, masses, slabs, houses, trees, parked, beacons, paintFar, paintNear, field, woods };
}
