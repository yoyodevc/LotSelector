// Tree models: a trunk with limbs and a crown of leaf cards, all reading one small painted texture. The leaves are
// lit as if the crown were a set of soft round clumps, which is what makes cards look like foliage.
import * as THREE from "three";
import { rng } from "../ground";
import type { Kind } from "./plan";

export const KINDS: Kind[] = ["broad", "rain", "flame", "palm", "shrub"];

type R = () => number;
/** Leaves, blossom, a palm frond and a plain patch for bark, in near-white so vertex colours decide the hue. */
export function makeLeafTexture(size = 1024) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d", { willReadFrequently: true })!, r = rng(404), S = size / 1024;
  g.scale(S, S);
  const leaf = (x: number, y: number, a: number, l: number, w: number, v: number, warm: number) => {
    g.save(); g.translate(x, y); g.rotate(a);
    g.fillStyle = `rgb(${v * (0.86 + warm)},${v},${v * (0.70 - warm * 0.4)})`;
    g.beginPath(); g.moveTo(-l / 2, 0); g.quadraticCurveTo(0, -w, l / 2, 0); g.quadraticCurveTo(0, w, -l / 2, 0); g.fill();
    g.restore();
  };
  const cluster = (cx: number, cy: number, R: number, n: number, l: number, w: number) => {
    // back to front: dark inner leaves first, sunlit ones last
    for (let i = 0; i < n; i++) {
      const t = i / n, a = r() * 6.283, d = Math.pow(r(), 0.62) * R * (0.86 + 0.14 * Math.sin(a * 5 + cx)), x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
      leaf(x, y, a + (r() - 0.5) * 2.2, l * (0.7 + r() * 0.6), w * (0.7 + r() * 0.6), 105 + 120 * t + r() * 30, (r() - 0.5) * 0.16);
    }
  };
  cluster(256, 256, 218, 620, 46, 13);    // broad leaves
  cluster(768, 256, 222, 1500, 24, 7);    // fine, feathery leaves
  // a palm frond: leaflets on both sides of the midrib, longest in the middle, tip at the right
  g.strokeStyle = "rgb(205,200,130)"; g.lineWidth = 9; g.beginPath(); g.moveTo(4, 768); g.lineTo(1000, 768); g.stroke();
  for (let i = 0; i < 118; i++) for (const s of [-1, 1]) {
    const t = (i + r() * 0.5) / 118, x = 40 + t * 975, len = 118 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.86)), 0.55) * (0.86 + r() * 0.2);
    const a = s * (1.12 - t * 0.62 + (r() - 0.5) * 0.1), v = 150 + r() * 100;
    leaf(x + (Math.cos(a) * len) / 2, 768 + (Math.sin(a) * len) / 2, a, len, 7.5, v, 0.03);
  }
  g.fillStyle = "#fff"; g.fillRect(0, 960, 64, 64);
  // colour carries on under the transparent parts, so edges do not turn dark or white when the texture shrinks
  const img = g.getImageData(0, 0, size, size), d = img.data, out = new Uint8Array(size * size * 4);
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    out[i] = d[i] * a + 150 * (1 - a); out[i + 1] = d[i + 1] * a + 176 * (1 - a); out[i + 2] = d[i + 2] * a + 116 * (1 - a); out[i + 3] = d[i + 3];
  }
  const t = new THREE.DataTexture(out, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
const UV = { broad: [0.02, 0.02, 0.48, 0.48], fine: [0.52, 0.02, 0.98, 0.48], solid: [0.02, 0.96, 0.04, 0.98] } as const;

class Plant {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = [];
  v(p: THREE.Vector3, n: THREE.Vector3, u: number, w: number, c: THREE.Color, k = 1) {
    this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); this.uv.push(u, w); this.col.push(c.r * k, c.g * k, c.b * k);
  }
  limb(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, c: THREE.Color, sides = 6) {
    const d = b.clone().sub(a).normalize(), s = new THREE.Vector3(1, 0, 0.01).cross(d).normalize(), t = d.clone().cross(s), [u, w] = [0.03, 0.97];
    for (let i = 0; i < sides; i++) {
      const at = (k: number) => { const q = (k / sides) * Math.PI * 2; return s.clone().multiplyScalar(Math.cos(q)).addScaledVector(t, Math.sin(q)); };
      const n0 = at(i), n1 = at(i + 1), a0 = a.clone().addScaledVector(n0, r0), a1 = a.clone().addScaledVector(n1, r0), b0 = b.clone().addScaledVector(n0, r1), b1 = b.clone().addScaledVector(n1, r1);
      for (const [p, n] of [[a0, n0], [a1, n1], [b0, n0], [b0, n0], [a1, n1], [b1, n1]] as const) this.v(p, n, u, w, c);
    }
  }
  /** One leaf card, lit like a point on the clump it belongs to. */
  card(p: THREE.Vector3, n: THREE.Vector3, size: number, spin: number, uv: readonly number[], c: THREE.Color, shade: number, clump: THREE.Vector3) {
    const t = new THREE.Vector3(Math.abs(n.y) > 0.9 ? 1 : 0, Math.abs(n.y) > 0.9 ? 0 : 1, 0).cross(n).normalize().applyAxisAngle(n, spin), b = n.clone().cross(t), h = size / 2;
    const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => ({ p: p.clone().addScaledVector(t, i * h).addScaledVector(b, j * h), u: i < 0 ? uv[0] : uv[2], w: j < 0 ? uv[1] : uv[3] }));
    for (const i of [0, 1, 2, 0, 2, 3]) { const m = q[i].p.clone().sub(clump).normalize(); this.v(q[i].p, m, q[i].u, q[i].w, c, shade); }
  }
  done() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    return g;
  }
}
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const inBall = (r: R) => { const a = r() * 6.283, y = r() * 2 - 1, s = Math.sqrt(1 - y * y); return V(Math.cos(a) * s, y, Math.sin(a) * s); };

interface Clump { c: THREE.Vector3; r: THREE.Vector3 }
function crown(p: Plant, r: R, clumps: Clump[], cards: number, size: number, uv: readonly number[], greens: string[], blossom?: { colors: string[]; share: number }) {
  const lo = Math.min(...clumps.map((q) => q.c.y - q.r.y)), hi = Math.max(...clumps.map((q) => q.c.y + q.r.y));
  const area = clumps.map((q) => q.r.x * q.r.z + q.r.x * q.r.y), total = area.reduce((a, b) => a + b, 0);
  const mid = clumps.reduce((a, q) => a.add(q.c), V(0, 0, 0)).multiplyScalar(1 / clumps.length);
  const tone = greens.map((g) => new THREE.Color(g)), bloom = blossom?.colors.map((g) => new THREE.Color(g)) ?? [];
  clumps.forEach((q, k) => {
    const n = Math.max(3, Math.round((cards * area[k]) / total)), hue = tone[k % tone.length];
    for (let i = 0; i < n; i++) {
      const d = inBall(r); if (d.y < -0.55) d.y *= -0.6;
      d.normalize();
      const at = q.c.clone().add(d.clone().multiply(q.r).multiplyScalar(0.70 + r() * 0.30));
      const face = d.clone().add(inBall(r).multiplyScalar(0.75)).normalize();
      // light only reaches the outside of the crown
      const top = (at.y - lo) / (hi - lo), out = Math.min(1, at.distanceTo(mid) / (q.c.distanceTo(mid) + q.r.x));
      const shade = 1.25 * (0.48 + 0.52 * Math.pow(top, 0.8)) * (0.72 + 0.28 * out) * (0.88 + r() * 0.24);
      const flower = blossom && d.y > -0.1 && r() < blossom.share;
      p.card(at, face, size * (0.8 + r() * 0.45), r() * 6.283, uv, flower ? bloom[Math.floor(r() * bloom.length)] : hue.clone().offsetHSL((r() - 0.5) * 0.02, 0, (r() - 0.5) * 0.03), shade, q.c.clone().lerp(mid, 0.35).add(V(0, -q.r.y * 0.4, 0)));
    }
  });
}

/** Builds one tree about 9 m tall (12 for a palm), origin at the foot of the trunk. `full` 1 is a close-up model. */
export function treeGeometry(kind: Kind, seed: number, full: number) {
  const p = new Plant(), r = rng(seed * 7919 + 13), bark = new THREE.Color(kind === "palm" ? "#8d7b66" : "#5d4a3a");
  const n = (k: number) => Math.max(8, Math.round(k * full));
  if (kind === "shrub") {
    crown(p, r, [{ c: V(0, 0.55, 0), r: V(0.85, 0.62, 0.85) }, { c: V(0.55, 0.4, 0.3), r: V(0.5, 0.42, 0.5) }], n(22), 0.8, UV.broad, ["#6f9a3f", "#5a8536"], r() < 0.5 ? { colors: ["#e0559a", "#f2f0e6"], share: 0.22 } : undefined);
    return p.done();
  }
  if (kind === "palm") {
    const lean = V(1.1 + r() * 0.9, 0, (r() - 0.5) * 0.9), H = 9.6, at = (t: number) => V(lean.x * t * t, H * t, lean.z * t * t), segs = full > 0.6 ? 7 : 4;
    for (let i = 0; i < segs; i++) p.limb(at(i / segs), at((i + 1) / segs), 0.27 - (0.11 * i) / segs + (i ? 0 : 0.08), 0.27 - (0.11 * (i + 1)) / segs, i % 2 ? bark : bark.clone().multiplyScalar(0.86), full > 0.6 ? 7 : 5);
    const top = at(1), fr = full > 0.6 ? 19 : 13, S = full > 0.6 ? 6 : 4, green = new THREE.Color("#7fa244"), old = new THREE.Color("#a39a52");
    for (let f = 0; f < fr; f++) {
      const yaw = f * 2.39996 + r() * 0.3, age = f / fr, up = 1.05 - age * 1.35 + r() * 0.12, L = 4.3 + r() * 0.9, droop = 0.85 + age * 0.35;
      const dir = V(Math.cos(yaw), 0, Math.sin(yaw)), side = V(-dir.z, 0, dir.x), tone = green.clone().lerp(old, Math.max(0, age - 0.75) * 2.4);
      const c = (t: number) => top.clone().addScaledVector(dir, L * t * (1 - 0.13 * t * t)).add(V(0, L * (up * t - droop * t * t), 0));
      for (let i = 0; i < S; i++) {
        const t0 = i / S, t1 = (i + 1) / S, a = c(t0), b = c(t1), sh0 = 0.66 + 0.34 * t0, sh1 = 0.66 + 0.34 * t1;
        // two halves folded down from the midrib
        for (const s of [1, -1]) {
          const w = V(side.x * s * 0.92, -0.42, side.z * s * 0.92), a1 = a.clone().add(w), b1 = b.clone().add(w);
          const nn = V(-w.y * side.x * s + dir.x * 0.3 * t0, 0.9, -w.y * side.z * s + dir.z * 0.3 * t0).normalize(), e = s > 0 ? 0.625 : 0.875;
          p.v(a, nn, t0, 0.75, tone, sh0); p.v(a1, nn, t0, e, tone, sh0 * 0.9); p.v(b, nn, t1, 0.75, tone, sh1);
          p.v(b, nn, t1, 0.75, tone, sh1); p.v(a1, nn, t0, e, tone, sh0 * 0.9); p.v(b1, nn, t1, e, tone, sh1 * 0.9);
        }
      }
    }
    return p.done();
  }
  const wide = kind !== "broad", fork = V((r() - 0.5) * 0.4, wide ? 2.3 : 2.5, (r() - 0.5) * 0.4), clumps: Clump[] = [];
  p.limb(V(0, -0.4, 0), fork, wide ? 0.42 : 0.33, wide ? 0.32 : 0.24, bark, 7);
  const arms = wide ? 6 : 5;
  for (let i = 0; i < arms; i++) {
    const a = (i / arms) * 6.283 + r() * 0.6;
    if (wide) {
      const R = 3.3 + r() * 1.3, tip = V(Math.cos(a) * R, 6.1 + r() * 0.7, Math.sin(a) * R), mid = fork.clone().lerp(tip, 0.45).add(V(0, 0.4, 0));
      p.limb(fork, mid, 0.2, 0.13, bark, 5); p.limb(mid, tip, 0.13, 0.05, bark, 4);
      clumps.push({ c: tip.clone().add(V(0, 0.35, 0)), r: V(2.3 + r() * 0.5, 0.95 + r() * 0.25, 2.3 + r() * 0.5) });
    } else {
      const R = 1.25 + r() * 0.8, tip = V(Math.cos(a) * R, 4.6 + r() * 1.7, Math.sin(a) * R);
      p.limb(fork, tip, 0.15, 0.05, bark, 5);
      clumps.push({ c: tip, r: V(1.65 + r() * 0.5, 1.4 + r() * 0.4, 1.65 + r() * 0.5) });
    }
  }
  if (wide) { clumps.push({ c: V(0, 7.35, 0), r: V(3.2, 1.15, 3.2) }); crown(p, r, clumps, n(118), 2.5, UV.fine, kind === "flame" ? ["#7c9a3c", "#6d8f38"] : ["#6c8f3a", "#5c8033", "#7d9c45"], kind === "flame" ? { colors: ["#ef4a1f", "#f26a26", "#d93a1c"], share: 0.62 } : undefined); }
  else { clumps.push({ c: V(0.1, 6.9, 0), r: V(1.9, 1.6, 1.9) }, { c: V(0, 5.3, 0), r: V(2.3, 1.7, 2.3) }); crown(p, r, clumps, n(96), 2.05, UV.broad, ["#5f8a36", "#4f7a30", "#6d963f", "#587f34"]); }
  return p.done();
}
