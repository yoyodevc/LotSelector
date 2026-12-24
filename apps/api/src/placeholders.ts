// Generates the demo house models as GLB files from architectural parts: seamed metal roofs with gutters, framed
// windows, panelled doors, porches, balconies with railings, planters. The thumbnails are pictures of the same
// models, drawn here by a small software renderer, so the catalogue shows exactly what stands on the lot.
// Front of every house faces +z; origin is the centre of the footprint.
import { deflateSync } from "node:zlib";

type V = [number, number, number];
type Tri = [V, V, V];

export type MatName = "wall" | "wall2" | "roof" | "trim" | "glass" | "door" | "base" | "wood" | "frame" | "stone" | "leaf" | "bloom" | "rib";
interface Mat { color: [number, number, number]; rough: number; metal?: number }
export interface Palette { wall: string; wall2: string; roof: string; trim: string; door: string }

const hex = (h: string): [number, number, number] => {
  const n = parseInt(h.slice(1), 16);
  // glTF base colors are linear
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.pow(c / 255, 2.2)) as [number, number, number];
};
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V, b: V, k = 1): V => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const mix = (a: V, b: V, t: number): V => add(a, sub(b, a), t);
const cross = (u: V, v: V): V => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
const unit = (v: V): V => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

/** Which wall something sits on: +z front, -z back, +x right, -x left. */
type Face = "front" | "back" | "right" | "left";

class Builder {
  tris: Record<MatName, Tri[]> = { wall: [], wall2: [], roof: [], trim: [], glass: [], door: [], base: [], wood: [], frame: [], stone: [], leaf: [], bloom: [], rib: [] };
  quad(m: MatName, a: V, b: V, c: V, d: V) {
    this.tris[m].push([a, b, c], [a, c, d]);
  }
  box(m: MatName, cx: number, y0: number, cz: number, w: number, h: number, d: number, under = false) {
    const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2, y1 = y0 + h;
    this.quad(m, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
    this.quad(m, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
    this.quad(m, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]);
    this.quad(m, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    this.quad(m, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
    if (under || y0 > 0.4) this.quad(m, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
  }
  /** A box on a wall. s runs along the wall, y up, o outward from the wall plane at p. */
  on(face: Face, p: number, m: MatName, s: number, y: number, o: number, w: number, h: number, d: number) {
    if (face === "front") this.box(m, s, y, p + o + d / 2, w, h, d, true);
    else if (face === "back") this.box(m, s, y, p - o - d / 2, w, h, d, true);
    else if (face === "right") this.box(m, p + o + d / 2, y, s, d, h, w, true);
    else this.box(m, p - o - d / 2, y, s, d, h, w, true);
  }
  /** One sloping roof plane from the eave a-b up to the ridge d-c, with standing seams running down it. */
  slope(a: V, b: V, c: V, d: V, seam = 0.52) {
    this.quad("roof", a, b, c, d);
    const n = unit(cross(sub(b, a), sub(d, a))), len = Math.hypot(...sub(b, a)), ex = unit(sub(b, a)), up = 0.055, hw = 0.028;
    const at = (s: number): V | null => {
      // where the seam that starts s metres along the eave meets the hip or the ridge
      const L = (p: V) => { const q = sub(p, a); return q[0] * ex[0] + q[1] * ex[1] + q[2] * ex[2]; };
      const sd = L(d), sc = L(c);
      const rise = (p: V, t: number, q: V) => { const base = mix(a, b, s / len); const target = mix(p, q, t); return Math.hypot(...sub(target, base)) < 0.3 ? null : target; };
      if (s < sd - 1e-3) return rise(a, s / sd, d);
      if (s > sc + 1e-3) return rise(b, (len - s) / (len - sc), c);
      return rise(d, sc - sd < 1e-3 ? 0 : (s - sd) / (sc - sd), c);
    };
    for (let s = seam / 2; s < len; s += seam) {
      const top = at(s), foot = mix(a, b, s / len);
      if (!top) continue;
      const l0 = add(foot, ex, -hw), r0 = add(foot, ex, hw), l1 = add(top, ex, -hw), r1 = add(top, ex, hw), h = (p: V) => add(p, n, up);
      this.quad("rib", h(l0), h(r0), h(r1), h(l1));
      this.quad("rib", l0, h(l0), h(l1), l1); this.quad("rib", h(r0), r0, r1, h(r1));
    }
  }
  /** The board under and around the eaves, with a gutter along the front and back. */
  eaves(x0: number, x1: number, z0: number, z1: number, y: number, soffit: MatName = "trim") {
    this.quad(soffit, [x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]);
    const t = 0.2;
    this.box("trim", (x0 + x1) / 2, y, z1 + 0.03, x1 - x0 + 0.12, t, 0.06); this.box("trim", (x0 + x1) / 2, y, z0 - 0.03, x1 - x0 + 0.12, t, 0.06);
    this.box("trim", x1 + 0.03, y, (z0 + z1) / 2, 0.06, t, z1 - z0); this.box("trim", x0 - 0.03, y, (z0 + z1) / 2, 0.06, t, z1 - z0);
  }
  /** Hip roof over a w x d box with overhang o. */
  hip(cx: number, y: number, cz: number, w: number, d: number, rise: number, o = 0.7, soffit: MatName = "trim") {
    const x0 = cx - w / 2 - o, x1 = cx + w / 2 + o, z0 = cz - d / 2 - o, z1 = cz + d / 2 + o, e = y + 0.2, t = e + rise;
    const alongX = w >= d, k = (alongX ? d : w) / 2 + o;
    const p: V = alongX ? [x0 + k, t, cz] : [cx, t, z0 + k], q: V = alongX ? [x1 - k, t, cz] : [cx, t, z1 - k];
    this.eaves(x0, x1, z0, z1, y, soffit);
    if (alongX) {
      this.slope([x0, e, z1], [x1, e, z1], q, p); this.slope([x1, e, z0], [x0, e, z0], p, q);
      this.slope([x1, e, z1], [x1, e, z0], q, q); this.slope([x0, e, z0], [x0, e, z1], p, p);
    } else {
      this.slope([x0, e, z1], [x1, e, z1], q, q); this.slope([x1, e, z0], [x0, e, z0], p, p);
      this.slope([x1, e, z1], [x1, e, z0], p, q); this.slope([x0, e, z0], [x0, e, z1], q, p);
    }
    const mx = (p[0] + q[0]) / 2, mz = (p[2] + q[2]) / 2;
    this.box("roof", mx, t - 0.05, mz, alongX ? q[0] - p[0] + 0.3 : 0.22, 0.13, alongX ? 0.22 : q[2] - p[2] + 0.3);
  }
  /** Gable roof with its ridge along x, or along z when turned; the ends are filled with `end`. */
  gable(cx: number, y: number, cz: number, w: number, d: number, rise: number, o = 0.55, turned = false, end: MatName = "wall") {
    const half = (turned ? w : d) / 2, long = (turned ? d : w) / 2, t = 0.16, drop = (rise / half) * o;
    // (along the ridge, up, across it)
    const P = (l: number, yy: number, a: number): V => (turned ? [cx - a, yy, cz + l] : [cx + l, yy, cz + a]);
    const L = long + o, A = half + o, e = y - drop, top = y + rise;
    this.slope(P(-L, e + t, A), P(L, e + t, A), P(L, top + t, 0), P(-L, top + t, 0));
    this.slope(P(L, e + t, -A), P(-L, e + t, -A), P(-L, top + t, 0), P(L, top + t, 0));
    this.quad("trim", P(L, e, A), P(-L, e, A), P(-L, top, 0), P(L, top, 0)); this.quad("trim", P(-L, e, -A), P(L, e, -A), P(L, top, 0), P(-L, top, 0));
    for (const s of [1, -1]) {
      this.quad("trim", P(-L * s, e - 0.04, A * s), P(L * s, e - 0.04, A * s), P(L * s, e + t, A * s), P(-L * s, e + t, A * s)); // gutter board
      // barge boards and the wall under them
      const q = (a: V, b: V, c: V, d: V) => (s > 0 ? this.quad("trim", a, b, c, d) : this.quad("trim", d, c, b, a));
      q(P(L * s, e - 0.06, A), P(L * s, e - 0.06 , A - 0.001), P(L * s, top - 0.06, 0), P(L * s, top + t + 0.02, 0));
      q(P(L * s, e - 0.06, A), P(L * s, top - 0.06, 0), P(L * s, top + t + 0.02, 0), P(L * s, e + t + 0.02, A));
      q(P(L * s, top - 0.06, 0), P(L * s, e - 0.06, -A), P(L * s, e + t + 0.02, -A), P(L * s, top + t + 0.02, 0));
      const a = P(long * s, y, half), b = P(long * s, y, -half), c = P(long * s, top, 0);
      this.tris[end].push(s > 0 ? [a, b, c] : [a, c, b]);
    }
    const r0 = P(-L, 0, 0), r1 = P(L, 0, 0);
    this.box("roof", (r0[0] + r1[0]) / 2, top + t - 0.05, (r0[2] + r1[2]) / 2, turned ? 0.22 : 2 * L, 0.12, turned ? 2 * L : 0.22);
  }
  /** Framed window: dark frame with depth, sill, `n` panes and an optional transom, shutters or a small awning. */
  window(face: Face, p: number, s: number, y: number, w: number, h: number, o: { n?: number; transom?: boolean; shutters?: boolean; hood?: boolean; sill?: boolean } = {}) {
    const f = 0.07, dp = 0.11, n = o.n ?? Math.max(1, Math.round(w / 0.9));
    this.on(face, p, "glass", s, y, 0, w, h, 0.03);
    this.on(face, p, "trim", s, y + h + f, 0, w + 0.34, 0.13, 0.07);
    for (const e of [-1, 1]) this.on(face, p, "frame", s + (e * (w + f)) / 2, y - f, 0, f, h + f * 2, dp);
    this.on(face, p, "frame", s, y + h, 0, w, f, dp); this.on(face, p, "frame", s, y - f, 0, w, f, dp);
    for (let i = 1; i < n; i++) this.on(face, p, "frame", s - w / 2 + (w * i) / n, y, 0.02, 0.05, h, 0.06);
    if (o.transom) this.on(face, p, "frame", s, y + h * 0.72, 0.02, w, 0.05, 0.06);
    if (o.sill !== false) this.on(face, p, "trim", s, y - f - 0.09, 0, w + 0.36, 0.09, 0.2);
    if (o.shutters) for (const e of [-1, 1]) { const c = s + e * (w / 2 + 0.33); this.on(face, p, "door", c, y - 0.05, 0, 0.42, h + 0.1, 0.05); for (let k = 0.12; k < h - 0.05; k += 0.16) this.on(face, p, "door", c, y + k, 0.05, 0.32, 0.05, 0.03); }
    if (o.hood) { this.on(face, p, "frame", s, y + h + 0.24, 0, w + 0.6, 0.07, 0.75); }
  }
  /** Panelled door with a frame, a handle and a lit side window. */
  door(p: number, x: number, y: number, w: number, h: number, light = 0) {
    this.box("trim", x + light / 2, y, p + 0.03, w + light + 0.22, h + 0.12, 0.06);
    this.box("door", x, y, p + 0.07, w, h, 0.05);
    for (const [a, b] of [[0.08, 0.40], [0.46, 0.92]] as const) for (const s of [-1, 1]) this.box("door", x + s * w * 0.23, y + h * a, p + 0.105, w * 0.34, h * (b - a), 0.03);
    this.box("frame", x + w * 0.38, y + h * 0.36, p + 0.14, 0.05, 0.42, 0.05);
    if (light) this.box("glass", x + w / 2 + light / 2 + 0.03, y + 0.1, p + 0.06, light - 0.1, h - 0.14, 0.04);
  }
  /** Railing from a to b: posts, a handrail and thin uprights. */
  railing(x0: number, z0: number, x1: number, z1: number, y: number, m: MatName = "frame", h = 1.0) {
    const L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(2, Math.round(L / 0.14)), along = Math.abs(x1 - x0) > Math.abs(z1 - z0);
    this.box(m, (x0 + x1) / 2, y + h - 0.05, (z0 + z1) / 2, along ? L + 0.06 : 0.08, 0.06, along ? 0.08 : L + 0.06, true);
    this.box(m, (x0 + x1) / 2, y + 0.08, (z0 + z1) / 2, along ? L : 0.04, 0.04, along ? 0.04 : L, true);
    for (let i = 0; i <= n; i++) { const t = i / n, w = i % 9 === 0 || i === n ? 0.07 : 0.022; this.box(m, x0 + (x1 - x0) * t, y, z0 + (z1 - z0) * t, w, h - 0.03, w); }
  }
  /** Lapped boards along a wall. */
  boards(face: Face, p: number, s0: number, s1: number, y0: number, y1: number, m: MatName, pitch = 0.22) {
    for (let y = y0; y < y1 - 0.02; y += pitch) this.on(face, p, m, (s0 + s1) / 2, y, 0, s1 - s0, Math.min(pitch, y1 - y) - 0.03, 0.035);
  }
  /** Courses of stone blocks with staggered joints and slightly uneven faces. */
  stonework(face: Face, p: number, s0: number, s1: number, y0: number, y1: number, seed = 1) {
    let q = seed * 7919;
    const r = () => ((q = (q * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let y = y0; y < y1 - 0.05; ) {
      const h = Math.min(y1 - y, 0.2 + r() * 0.14);
      for (let s = s0; s < s1 - 0.03; ) { const w = Math.min(s1 - s, 0.34 + r() * 0.5); this.on(face, p, "stone", s + w / 2, y, 0, w - 0.02, h - 0.02, 0.05 + r() * 0.05); s += w; }
      y += h;
    }
  }
  steps(x: number, z: number, w: number, y: number, n: number) {
    for (let i = 0; i < n; i++) this.box("base", x, 0, z + 0.3 * i + 0.15, w, y - (y / n) * i - (y / n) * 0.02, 0.3);
  }
  /** A planter or window box with a hedge and flowers. */
  planter(x: number, y: number, z: number, w: number, d: number, m: MatName = "base", h = 0.34) {
    this.box(m, x, y, z, w, h, d, true);
    const long = Math.max(w, d), n = Math.max(2, Math.round(long / 0.32));
    for (let i = 0; i < n; i++) {
      const t = ((i + 0.5) / n - 0.5) * long, g = 0.2 + ((i * 37) % 10) * 0.016, px = w > d ? x + t : x, pz = w > d ? z : z + t;
      this.box("leaf", px, y + h - 0.02, pz, Math.min(w, 0.3) * 0.94, g, Math.min(d, 0.3) * 0.94);
      if (i % 2) this.box("bloom", px, y + h + g - 0.05, pz + d * 0.1, 0.12, 0.1, 0.12);
    }
  }
  lamp(face: Face, p: number, s: number, y: number) { this.on(face, p, "frame", s, y + 0.2, 0, 0.12, 0.06, 0.14); this.on(face, p, "glass", s, y, 0.03, 0.09, 0.2, 0.09); }
  downpipe(x: number, z: number, y: number) { this.box("trim", x, 0, z, 0.09, y, 0.09); }
}

function toGlb(b: Builder, mats: Record<MatName, Mat>, yard: Yard): Buffer {
  const names = (Object.keys(b.tris) as MatName[]).filter((k) => b.tris[k].length);
  const bin: Buffer[] = [];
  const views: any[] = [], accessors: any[] = [], prims: any[] = [];
  let offset = 0;
  const push = (buf: Buffer, target: number) => {
    if (buf.length % 4) buf = Buffer.concat([buf, Buffer.alloc(4 - (buf.length % 4))]);
    views.push({ buffer: 0, byteOffset: offset, byteLength: buf.length, target });
    bin.push(buf);
    offset += buf.length;
    return views.length - 1;
  };
  names.forEach((m, mi) => {
    const pos: number[] = [], nor: number[] = [];
    for (const [a, bb, c] of b.tris[m]) {
      const u = [bb[0] - a[0], bb[1] - a[1], bb[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const l = Math.hypot(n[0], n[1], n[2]) || 1;
      n = n.map((x) => x / l);
      for (const p of [a, bb, c]) { pos.push(...p); nor.push(...n); }
    }
    const count = pos.length / 3;
    const min = [0, 1, 2].map((k) => Math.min(...pos.filter((_, j) => j % 3 === k)));
    const max = [0, 1, 2].map((k) => Math.max(...pos.filter((_, j) => j % 3 === k)));
    accessors.push({ bufferView: push(Buffer.from(new Float32Array(pos).buffer), 34962), componentType: 5126, count, type: "VEC3", min, max });
    accessors.push({ bufferView: push(Buffer.from(new Float32Array(nor).buffer), 34962), componentType: 5126, count, type: "VEC3" });
    prims.push({ attributes: { POSITION: mi * 2, NORMAL: mi * 2 + 1 }, material: mi });
  });
  const binBuf = Buffer.concat(bin);
  const json = {
    asset: { version: "2.0", generator: "lot-selector-demo-houses" },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: "house", extras: { yard } }], meshes: [{ primitives: prims }],
    materials: names.map((m) => ({ name: m, doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [...mats[m].color, 1], metallicFactor: mats[m].metal ?? 0, roughnessFactor: mats[m].rough } })),
    accessors, bufferViews: views, buffers: [{ byteLength: binBuf.length }],
  };
  let jb = Buffer.from(JSON.stringify(json));
  if (jb.length % 4) jb = Buffer.concat([jb, Buffer.alloc(4 - (jb.length % 4), 0x20)]);
  const head = Buffer.alloc(12);
  head.write("glTF", 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + jb.length + 8 + binBuf.length, 8);
  const jh = Buffer.alloc(8); jh.writeUInt32LE(jb.length, 0); jh.write("JSON", 4);
  const bh = Buffer.alloc(8); bh.writeUInt32LE(binBuf.length, 0); bh.write("BIN\0", 4);
  return Buffer.concat([head, jh, jb, bh, binBuf]);
}

const matsFor = (p: Palette): Record<MatName, Mat> => ({
  wall: { color: hex(p.wall), rough: 0.92 }, wall2: { color: hex(p.wall2), rough: 0.88 }, roof: { color: hex(p.roof), rough: 0.62 },
  rib: { color: hex(p.roof).map((c) => Math.min(1, c * 1.22 + 0.008)) as [number, number, number], rough: 0.6 },
  trim: { color: hex(p.trim), rough: 0.7 }, glass: { color: hex("#2c3e4a"), rough: 0.08, metal: 0.4 }, door: { color: hex(p.door), rough: 0.6 },
  base: { color: hex("#a8a297"), rough: 1 }, wood: { color: hex("#8a5f3c"), rough: 0.75 }, frame: { color: hex("#2b2f31"), rough: 0.5 },
  stone: { color: hex("#9b9183"), rough: 1 }, leaf: { color: hex("#5c7f3a"), rough: 1 }, bloom: { color: hex("#d9607e"), rough: 0.9 },
});

export type HouseKind = "cottage" | "family" | "villa";

/** Single storey, 8 x 8 m: a gabled craftsman cottage with a front porch and a chimney. */
function cottage(b: Builder) {
  const W = 8, D = 8, F = 0.42, H = 2.9, T = F + H, z = D / 2, x = W / 2;
  b.box("base", 0, 0, 0, W + 0.16, F, D + 0.16);
  b.box("wall", 0, F, 0, W, H, D);
  b.stonework("front", z, 0.35, x, F, F + 0.82, 2);
  b.on("front", z, "trim", (0.35 + x) / 2, F + 0.82, 0, x - 0.35, 0.08, 0.14);
  for (const s of [-1, 1]) for (const e of [-1, 1]) b.box("trim", s * (x + 0.01), F, e * (z + 0.01), 0.16, H, 0.16);
  b.gable(0, T, 0, W, D, 2.5, 0.55);
  // boarded gable ends with a vent
  for (const s of [-1, 1]) for (let y = 0.05; y < 2.2; y += 0.24) { const half = (1 - (y + 0.2) / 2.5) * z; b.on(s > 0 ? "right" : "left", s * x, "wall2", 0, T + y, 0, half * 2, 0.2, 0.05); }
  for (const [s, q] of [["right", x], ["left", -x]] as const) { b.on(s, q, "trim", 0, T + 1.0, 0.04, 0.72, 0.72, 0.06); for (let y = 0.1; y < 0.62; y += 0.13) b.on(s, q, "frame", 0, T + 1.0 + y, 0.09, 0.54, 0.05, 0.03); }
  // porch: deck, stone piers with tapered posts, its own gable facing the street
  const px = -1.75, pw = 3.9, pz = 1.75;
  b.box("wood", px, 0, z + pz / 2, pw, F - 0.02, pz);
  for (let i = 0; i < 12; i++) b.box("wood", px, F - 0.02, z + 0.08 + i * 0.145, pw + 0.08, 0.035, 0.125);
  b.steps(px, z + pz, 1.5, F, 2);
  for (const s of [-1, 1]) { const q = px + s * (pw / 2 - 0.26); b.box("stone", q, 0, z + pz - 0.27, 0.5, F + 0.85, 0.5); b.box("trim", q, F + 0.85, z + pz - 0.27, 0.58, 0.08, 0.58); b.box("trim", q, F + 0.93, z + pz - 0.27, 0.24, 1.55, 0.24); b.box("trim", q, F + 2.44, z + pz - 0.27, 0.4, 0.12, 0.4); }
  b.railing(px - pw / 2 + 0.55, z + pz - 0.27, px - 0.85, z + pz - 0.27, F, "trim", 0.86); b.railing(px + 0.85, z + pz - 0.27, px + pw / 2 - 0.55, z + pz - 0.27, F, "trim", 0.86);
  b.railing(px - pw / 2 + 0.12, z + 0.1, px - pw / 2 + 0.12, z + pz - 0.5, F, "trim", 0.86);
  b.box("trim", px, F + 2.55, z + pz - 0.27, pw + 0.1, 0.24, 0.26);
  b.gable(px, F + 2.74, z + pz / 2 - 0.55, pw, pz + 1.1, 1.05, 0.3, true, "wall2");
  b.box("wood", px, F + 2.98, z + pz + 0.02, 0.1, 0.72, 0.08); b.box("wood", px, F + 2.98, z + pz + 0.02, 1.9, 0.1, 0.08);
  b.door(z, px - 0.35, F, 1.0, 2.15, 0.42); b.lamp("front", z, px - 1.12, F + 1.65); b.planter(px + 1.35, F, z + 0.3, 0.7, 0.36, "wood", 0.36);
  b.window("front", z, 2.05, F + 1.06, 1.9, 1.3, { n: 3, transom: true, shutters: true });
  b.planter(2.05, F + 0.62, z + 0.28, 1.9, 0.26, "wood", 0.24);
  for (const [s, q] of [["right", x], ["left", -x]] as const) { b.window(s, q, -2.1, F + 0.95, 1.3, 1.3, { n: 2, shutters: true }); b.window(s, q, 1.7, F + 0.95, 1.3, 1.3, { n: 2, shutters: true }); }
  b.window("back", -z, -1.9, F + 1.0, 1.5, 1.2, { n: 2 }); b.window("back", -z, 2.3, F + 1.3, 0.8, 0.8, { n: 1 });
  b.box("door", 0.5, F, -z - 0.05, 0.9, 2.1, 0.06); b.steps(0.5, -z - 0.62, 1.3, F, 1); b.box("trim", 2.9, F + 0.1, -z - 0.3, 0.9, 0.62, 0.36);
  // chimney
  b.box("stone", 2.5, T + 0.6, -1.5, 0.86, 2.6, 0.66); b.box("trim", 2.5, T + 3.2, -1.5, 1.02, 0.12, 0.82); b.box("frame", 2.5, T + 3.32, -1.5, 0.5, 0.22, 0.34);
  b.downpipe(x + 0.12, z + 0.02, T - 0.1); b.downpipe(-x - 0.12, -z - 0.02, T - 0.1);
}

/** Two storeys, 9 x 9 m, with an attached garage on the left, a gabled bay and a balcony over the entrance. */
function family(b: Builder) {
  const W = 9, D = 8.6, F = 0.35, H = 2.95, U = F + H, T = U + H, z = 4.1, x = W / 2, zb = z - D;
  const cz = (z + zb) / 2;
  b.box("base", 0, 0, cz, W + 0.16, F, D + 0.16);
  b.box("wall", 0, F, cz, W, H, D);
  b.box("wall2", 0, U, cz, W, H, D);
  for (const [f, q] of [["right", x], ["left", -x]] as const) b.boards(f, q, zb, z, U + 0.16, T, "wall2", 0.26);
  b.boards("front", z, -x, 1.1, U + 0.16, T, "wall2", 0.26); b.boards("back", zb, -x, x, U + 0.16, T, "wall2", 0.26);
  b.box("trim", 0, U - 0.05, cz, W + 0.18, 0.2, D + 0.18);
  for (const s of [-1, 1]) for (const e of [z, zb]) b.box("trim", s * (x + 0.02), F, e, 0.2, H * 2, 0.2);
  b.hip(0, T, cz, W, D, 2.3, 0.6);
  // the bay on the right rises through both floors to its own gable
  const bx = 2.75, bw = 3.2, bz = z + 0.75;
  b.box("base", bx, 0, z + 0.38, bw + 0.16, F, 0.9); b.box("wall", bx, F, z + 0.3, bw, H * 2, 0.9);
  b.stonework("front", bz, bx - bw / 2, bx + bw / 2, F, F + 0.72, 4); b.on("front", bz, "trim", bx, F + 0.72, 0, bw + 0.1, 0.08, 0.14);
  b.box("trim", bx, U - 0.05, z + 0.34, bw + 0.14, 0.2, 0.96);
  b.gable(bx, T - 0.02, z - 0.9, bw, 3.3, 1.35, 0.35, true, "wall2");
  b.on("front", bz, "wood", bx, T + 0.12, 0, 0.09, 0.8, 0.05); b.on("front", bz, "wood", bx, T + 0.12, 0, 1.7, 0.09, 0.05);
  b.window("front", bz, bx, F + 0.92, 2.3, 1.55, { n: 3, transom: true }); b.window("front", bz, bx, U + 0.75, 2.1, 1.5, { n: 3, transom: true });
  // entrance porch with the balcony above it
  const px = -1.55, pw = 5.1, pz = 1.5;
  b.box("base", px, 0, z + pz / 2, pw, F, pz); b.steps(px + 0.6, z + pz, 1.8, F, 2);
  for (const q of [px - pw / 2 + 0.2, px + 0.2 - 0.9, px + pw / 2 - 0.2]) { b.box("trim", q, F, z + pz - 0.2, 0.28, H - 0.2, 0.28); b.box("stone", q, F, z + pz - 0.2, 0.42, 0.7, 0.42); }
  b.box("trim", px, U - 0.22, z + pz / 2, pw + 0.16, 0.26, pz + 0.16, true);
  b.railing(px - pw / 2 + 0.05, z + pz - 0.02, px + pw / 2 - 0.05, z + pz - 0.02, U + 0.04); b.railing(px - pw / 2 + 0.05, z, px - pw / 2 + 0.05, z + pz - 0.02, U + 0.04);
  b.door(z, px + 0.6, F, 1.1, 2.25, 0.5); b.lamp("front", z, px - 0.3, F + 1.75); b.window("front", z, -3.15, F + 0.85, 1.4, 1.45, { n: 2 });
  b.window("front", z, -2.95, U + 0.12, 2.2, 2.2, { n: 3, sill: false }); b.window("front", z, -0.1, U + 0.85, 1.3, 1.4, { n: 2 });
  b.planter(-0.1, U + 0.04, z + 0.3, 1.3, 0.34, "base", 0.32);
  for (const q of [zb + 2.0, z - 2.2]) { b.window("right", x, q, F + 0.9, 1.5, 1.4, { n: 2, hood: true }); b.window("right", x, q, U + 0.85, 1.4, 1.35, { n: 2 }); b.window("left", -x, q, U + 0.85, 1.4, 1.35, { n: 2 }); }
  b.window("left", -x, zb + 1.1, F + 0.9, 1.2, 1.3, { n: 2 });
  for (const q of [-2.7, 2.7]) b.window("back", zb, q, U + 0.85, 1.6, 1.35, { n: 2 });
  b.window("back", zb, -2.3, F + 0.05, 2.8, 2.2, { n: 3, sill: false }); b.window("back", zb, 2.6, F + 0.95, 1.6, 1.3, { n: 2 }); b.box("trim", 0.6, F + 0.1, zb - 0.3, 0.9, 0.62, 0.36);
  // garage
  const gx = -x - 2.0, gw = 4, gd = 6.9, gz = z - 0.5 - gd / 2, gf = gz + gd / 2;
  b.box("base", gx, 0, gz, gw + 0.12, 0.15, gd + 0.12); b.box("wall", gx, 0.15, gz, gw, 2.75, gd);
  b.hip(gx + 0.05, 2.9, gz, gw - 0.1, gd, 1.25, 0.42);
  b.box("trim", gx, 0.15, gf + 0.04, 3.36, 2.42, 0.08);
  for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) b.box(i === 3 ? "glass" : "door", gx - 1.13 + k * 0.755, 0.2 + i * 0.57, gf + 0.09, 0.7, 0.52, 0.05);
  b.lamp("front", gf, gx - 1.82, 2.0); b.lamp("front", gf, gx + 1.82, 2.0); b.window("left", -x - gw, gz, 1.2, 1.4, 0.9, { n: 2 });
  b.downpipe(x + 0.12, z - 0.1, T); b.downpipe(-x - 0.12, z - 0.02, T); b.downpipe(x + 0.12, zb, T);
}

/** L-shaped, two storeys, modern tropical: deep eaves with a timber soffit, tall glass, a flat-roofed living wing with a roof terrace. */
function villa(b: Builder) {
  const W = 11, D = 9, F = 0.45, H = 3.1, U = F + H, T = U + H, zc = -1, z = zc + D / 2, zb = zc - D / 2, x = W / 2;
  b.box("base", 0, 0, zc, W + 0.3, F, D + 0.3);
  b.box("wall", 0, F, zc, W, H, D); b.box("wall", 0, U, zc, W, H, D);
  b.box("trim", 0, U - 0.12, zc, W + 0.24, 0.28, D + 0.24);
  b.hip(0, T, zc, W, D, 1.75, 0.7, "wood");
  // upper floor: tall glass between timber fins
  b.on("front", z, "wood", -3.9, U + 0.16, 0, 2.8, H - 0.16, 0.06);
  for (let q = -5.2; q <= -2.55; q += 0.22) b.on("front", z, "wood", q, U + 0.16, 0.06, 0.07, H - 0.2, 0.14);
  b.window("front", z, -1.0, U + 0.2, 2.5, 2.45, { n: 3, sill: false, transom: true });
  b.window("front", z, 3.0, U + 0.2, 4.2, 2.45, { n: 4, sill: false, transom: true });
  // balcony outside the middle room
  b.box("trim", -1.0, U - 0.1, z + 0.55, 3.2, 0.2, 1.1, true); b.railing(-2.55, z + 1.05, 0.5, z + 1.05, U + 0.1); b.railing(-2.55, z + 0.05, -2.55, z + 1.05, U + 0.1); b.railing(0.5, z + 0.05, 0.5, z + 1.05, U + 0.1);
  // the entrance: a tall stone wall, a timber-lined canopy on slim posts
  b.stonework("front", z, -3.3, -2.35, F, U - 0.12, 7);
  b.box("base", -2.4, 0, z + 1.35, 4.9, F - 0.04, 2.7); b.steps(-2.0, z + 2.7, 2.6, F - 0.04, 2);
  b.box("trim", -2.5, U - 0.36, z + 1.4, 5.2, 0.2, 2.85); b.quad("wood", [-5.0, U - 0.365, z], [0.0, U - 0.365, z], [0.0, U - 0.365, z + 2.75], [-5.0, U - 0.365, z + 2.75]);
  for (const q of [-4.85, -0.15]) b.box("frame", q, F - 0.04, z + 2.6, 0.13, H - 0.3, 0.13);
  b.box("stone", -4.5, 0, z + 1.4, 0.5, F + 0.55, 2.3); b.planter(-4.5, F + 0.5, z + 1.4, 0.5, 2.2, "stone", 0.1);
  b.door(z, -1.3, F, 1.3, 2.5, 0.6); b.lamp("front", z, -2.25, F + 1.9);
  b.window("front", z, -4.35, F + 0.2, 1.5, 2.3, { n: 2, sill: false });
  // the living wing on the right, glass on two sides, with a terrace on its roof
  const wx = x - 2.5, ww = 5, wd = 5.9, wz = z + wd / 2, wf = z + wd;
  b.box("base", wx, 0, wz, ww + 0.24, F, wd + 0.2); b.box("wall2", wx, F, wz, ww, H, wd);
  b.box("trim", wx, U - 0.06, wz + 0.05, ww + 0.8, 0.34, wd + 0.7, true); b.quad("wood", [wx - ww / 2 - 0.38, U - 0.065, z], [wx + ww / 2 + 0.38, U - 0.065, z], [wx + ww / 2 + 0.38, U - 0.065, wf + 0.38], [wx - ww / 2 - 0.38, U - 0.065, wf + 0.38]);
  b.window("front", wf, wx, F + 0.1, 4.0, 2.6, { n: 4, sill: false, transom: true });
  b.window("right", x, wz + 0.5, F + 0.1, 3.6, 2.6, { n: 4, sill: false, transom: true });
  b.window("left", wx - ww / 2, wz + 0.9, F + 0.1, 3.0, 2.6, { n: 3, sill: false, transom: true });
  b.stonework("front", wf, wx + 2.12, wx + 2.5, F, U - 0.06, 9); b.stonework("front", wf, wx - 2.5, wx - 2.12, F, U - 0.06, 11);
  for (let i = 0; i < 20; i++) b.box("wood", wx, U + 0.28, z + 0.32 + i * 0.29, ww + 0.1, 0.035, 0.26);
  const ry = U + 0.28; b.railing(wx - ww / 2, wf + 0.12, wx + ww / 2, wf + 0.12, ry); b.railing(wx - ww / 2, z + 0.1, wx - ww / 2, wf + 0.12, ry); b.railing(wx + ww / 2, z + 0.1, wx + ww / 2, wf + 0.12, ry);
  b.planter(wx + 1.0, ry, wf - 0.2, 2.6, 0.4, "base", 0.42); b.planter(wx - ww / 2 + 0.35, ry, wz + 0.9, 0.4, 2.4, "base", 0.42);
  // pergola over half of the terrace
  for (const s of [-1, 1]) b.box("wood", wx + s * 2.1, ry, z + 3.3, 0.14, 2.35, 0.14);
  for (const s of [-1, 1]) b.box("wood", wx + s * 2.1, ry + 2.3, z + 1.7, 0.14, 0.18, 3.5, true);
  for (let i = 0; i < 11; i++) b.box("wood", wx, ry + 2.46, z + 0.18 + i * 0.32, 4.8, 0.13, 0.07, true);
  // sides and back
  for (const q of [zb + 1.9, z - 2.3]) { b.window("left", -x, q, F + 0.6, 1.9, 1.9, { n: 2, hood: true }); b.window("left", -x, q, U + 0.6, 1.9, 1.9, { n: 2 }); }
  b.window("right", x, zb + 2.4, F + 0.6, 2.0, 1.9, { n: 2, hood: true }); b.window("right", x, zb + 2.4, U + 0.6, 2.0, 1.9, { n: 2 }); b.window("right", x, z - 1.7, U + 0.6, 1.4, 1.9, { n: 2 });
  for (const q of [-3.6, 0, 3.6]) { b.window("back", zb, q, F + 0.1, 2.4, 2.4, { n: 3, sill: false }); b.window("back", zb, q, U + 0.6, 2.0, 1.8, { n: 2 }); }
  b.downpipe(-x - 0.14, z - 0.1, T); b.downpipe(-x - 0.14, zb + 0.1, T); b.downpipe(x + 0.14, zb + 0.1, T);
}

function build(kind: HouseKind) {
  const b = new Builder();
  (kind === "cottage" ? cottage : kind === "family" ? family : villa)(b);
  return b;
}

/** Where the driveway and the front path meet the house (middle, front face, width), so the map can lay them out on a lot. */
interface Yard { drive: { x: number; z: number; w: number }; path: { x: number; z: number; w: number } }
const YARD: Record<HouseKind, Yard> = {
  cottage: { drive: { x: 2.55, z: 4.75, w: 2.8 }, path: { x: -1.75, z: 6.35, w: 1.5 } },
  family: { drive: { x: -6.5, z: 3.65, w: 3.4 }, path: { x: -0.95, z: 6.2, w: 1.6 } },
  villa: { drive: { x: 3.0, z: 9.75, w: 4.4 }, path: { x: -2.0, z: 6.8, w: 2.2 } },
};

export const makeHouseGlb = (kind: HouseKind, p: Palette): Buffer => toGlb(build(kind), matsFor(p), YARD[kind]);

/** Smallest valid PNG writer: 8-bit RGB. */
function png(w: number, h: number, rgb: Uint8Array): Buffer {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const t = Buffer.concat([Buffer.from(type, "ascii"), data]), o = Buffer.alloc(8 + data.length + 4); o.writeUInt32BE(data.length, 0); t.copy(o, 4); o.writeUInt32BE(crc(t), 8 + data.length); return o; };
  const raw = Buffer.alloc(h * (w * 3 + 1));
  for (let y = 0; y < h; y++) Buffer.from(rgb.buffer, rgb.byteOffset + y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1);
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

/** Pictures the model from the front left with sun, shadows and a lawn. Depth-buffered triangles, 3 x 3 samples per pixel. */
function portrait(kind: HouseKind, p: Palette, w: number, h: number): Buffer {
  const b = build(kind), mats = matsFor(p), S = 3, W = w * S, H = h * S;
  const tris: { t: Tri; n: V; c: V; m: MatName }[] = [];
  for (const m of Object.keys(b.tris) as MatName[]) for (const t of b.tris[m]) tris.push({ t, n: unit(cross(sub(t[1], t[0]), sub(t[2], t[0]))), c: mats[m].color, m });
  const lawn = 25; // stays in front of the camera; it fades into the sky before its edge
  for (const t of [[[-lawn, 0, lawn], [lawn, 0, lawn], [lawn, 0, -lawn]], [[-lawn, 0, lawn], [lawn, 0, -lawn], [-lawn, 0, -lawn]]] as Tri[]) tris.push({ t, n: [0, 1, 0], c: hex("#5b7748"), m: "leaf" });
  const basis = (dir: V) => { const f = unit(dir), r = unit(cross(f, [0, 1, 0])); return { f, r, u: cross(r, f) }; };
  const dot = (a: V, q: V) => a[0] * q[0] + a[1] * q[1] + a[2] * q[2];
  const raster = (pts: [number, number, number][], n: number, m: number, hit: (k: number, z: number, i: number, j: number) => void) => {
    const [a, q, c] = pts, area = (q[0] - a[0]) * (c[1] - a[1]) - (q[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-9) return;
    const x0 = Math.max(0, Math.floor(Math.min(a[0], q[0], c[0]))), x1 = Math.min(n - 1, Math.ceil(Math.max(a[0], q[0], c[0]))), y0 = Math.max(0, Math.floor(Math.min(a[1], q[1], c[1]))), y1 = Math.min(m - 1, Math.ceil(Math.max(a[1], q[1], c[1])));
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      const X = i + 0.5, Y = j + 0.5, w1 = ((X - a[0]) * (c[1] - a[1]) - (Y - a[1]) * (c[0] - a[0])) / area, w2 = ((q[0] - a[0]) * (Y - a[1]) - (q[1] - a[1]) * (X - a[0])) / area;
      if (w1 < -1e-6 || w2 < -1e-6 || w1 + w2 > 1 + 1e-6) continue;
      hit(j * n + i, a[2] + (q[2] - a[2]) * w1 + (c[2] - a[2]) * w2, i, j);
    }
  };
  // the sun's view first, for shadows
  const sun = unit([-0.62, 0.92, 0.72]), L = basis([-sun[0], -sun[1], -sun[2]]), N = 900, span = 15, sm = new Float32Array(N * N).fill(1e9);
  const toSun = (v: V): [number, number, number] => [(dot(v, L.r) / span + 1) * 0.5 * N, (dot(v, L.u) / span + 1) * 0.5 * N, dot(v, L.f)];
  for (const { t } of tris) raster(t.map(toSun) as any, N, N, (k, z) => { if (z < sm[k]) sm[k] = z; });
  // the camera: far away with a long lens, so walls stay upright
  const mid: V = kind === "cottage" ? [0, 2.6, 0.4] : kind === "family" ? [-1.6, 3.5, 0] : [0, 3.6, 1.2], C = basis([0.60, -0.36, -1]), zoom = (kind === "cottage" ? 0.071 : kind === "family" ? 0.056 : 0.054) * W;
  const eye = 42, persp = (v: V): [number, number, number] => { const d = sub(v, mid), z = dot(d, C.f), k = eye / (eye + z); return [W / 2 + dot(d, C.r) * zoom * k * 0.78, H * 0.56 - dot(d, C.u) * zoom * k * 0.78, z * 0 - k]; };
  const depth = new Float32Array(W * H).fill(1e9), owner = new Int32Array(W * H).fill(-1);
  tris.forEach(({ t }, id) => raster(t.map(persp) as any, W, H, (k, z) => { if (z < depth[k]) { depth[k] = z; owner[k] = id; } }));
  const out = new Float32Array(w * h * 3), tone = (c: number) => { const v = c * 1.02; return Math.pow(Math.min(1, (v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14)), 1 / 2.2); };
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, id = owner[k], o = (Math.floor(j / S) * w + Math.floor(i / S)) * 3, sky = Math.min(1, j / (H * 0.62));
    const air: V = [0.50 + 0.36 * sky, 0.66 + 0.23 * sky, 0.84 + 0.09 * sky];
    let rgb = air;
    if (id >= 0) {
      const { n: n0, c, m } = tris[id], pk = -depth[k], z = eye / pk - eye, q = (eye + z) / (eye * 0.78 * zoom);
      const pos = add(add(add(mid, C.r, (i + 0.5 - W / 2) * q), C.u, (H * 0.56 - j - 0.5) * q), C.f, z);
      const n: V = dot(n0, C.f) > 0 ? [-n0[0], -n0[1], -n0[2]] : n0, s = toSun(add(pos, n, 0.05));
      let lit = 0;
      for (const [a, e] of [[0, 0], [1.4, 0.4], [-0.4, 1.4], [-1.4, -0.4], [0.4, -1.4]]) { const I = Math.floor(s[0] + a), J = Math.floor(s[1] + e); if (I < 0 || J < 0 || I >= N || J >= N || s[2] < sm[J * N + I] + 0.06) lit += 0.2; }
      const direct = Math.max(0, dot(n, sun)) * lit * 1.62, up = 0.5 + 0.5 * n[1], low = m === "leaf" ? 1 : 0.72 + 0.28 * Math.min(1, pos[1] / 1.5);
      rgb = [0, 1, 2].map((e) => c[e] * (direct * [1, 0.93, 0.80][e] + ([0.40, 0.50, 0.66][e] * up + [0.20, 0.20, 0.13][e] * (1 - up)) * low * 0.62)) as V;
      if (m === "glass") { const g = 0.08 + 0.24 * Math.max(0, n[2]) + 0.10 * Math.sin(pos[1] * 1.9 + pos[0] * 0.8); rgb = [rgb[0] + g * 0.55, rgb[1] + g * 0.70, rgb[2] + g * 0.82]; }
      const ground = pos[1] < 0.01, far = ground ? Math.min(1, Math.max(0, (Math.hypot(pos[0], pos[2]) - 10) / 12)) : 0, fade = far * far * (3 - 2 * far);
      if (ground) rgb = rgb.map((v) => v * (0.97 + 0.03 * Math.sin(pos[0] * 1.3 + 2 * Math.sin(pos[2] * 0.7)) + 0.02 * Math.sin(pos[2] * 2.9 + pos[0]))) as V;
      rgb = rgb.map((v, e) => tone(v) * (1 - fade) + air[e] * fade) as V;
    }
    for (let e = 0; e < 3; e++) out[o + e] += rgb[e] / (S * S);
  }
  return png(w, h, Uint8Array.from(out, (v) => Math.round(Math.min(1, Math.max(0, v)) * 255)));
}

/** Catalogue picture of a house model, as an SVG that carries the rendered image. */
export function makeThumbSvg(kind: HouseKind, label: string, p: Palette): string {
  const data = portrait(kind, p, 480, 336).toString("base64");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 140" role="img" aria-label="${label}"><image width="200" height="140" preserveAspectRatio="xMidYMid slice" href="data:image/png;base64,${data}"/></svg>`;
}
