// The city's ground, baked once into small textures that one shader reads: distance to the nearest road (so
// asphalt, kerbs, footpaths and lane lines stay razor sharp at any zoom), soft masks for shore, woods and paving,
// and two painted maps with driveways, gardens, plazas and the soft shade where buildings meet the ground.
import * as THREE from "three";
import type { P, SceneRoad } from "../geo";
import { lineOf } from "../geo";
import type { Ground } from "../ground";
import { fbm, smooth } from "../ground";
import type { Street } from "./streets";

export interface MapRect { x0: number; z0: number; size: number }
const FAR = 30; // distances are clamped to this many metres

export interface RoadField {
  rect: MapRect; n: number;
  /** distance to the nearest road edge, half width of that road, axis (0 across, 1 toward the bay), distance to the second road */
  data: Float32Array;
  at(x: number, z: number): number;
}

export function makeRoadField(streets: Street[], roads: SceneRoad[], rect: MapRect, n: number): RoadField {
  const data = new Float32Array(n * n * 4), owner = new Int16Array(n * n).fill(-1);
  for (let i = 0; i < n * n; i++) { data[i * 4] = FAR; data[i * 4 + 3] = FAR; }
  const px = rect.size / n;
  const splat = (id: number, a: P, b: P, half: number, axis: number, first = false, last = false) => {
    const m = half + 14;
    const i0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - m - rect.x0) / px)), i1 = Math.min(n - 1, Math.ceil((Math.max(a[0], b[0]) + m - rect.x0) / px));
    const j0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - m - rect.z0) / px)), j1 = Math.min(n - 1, Math.ceil((Math.max(a[1], b[1]) + m - rect.z0) / px));
    const dx = b[0] - a[0], dz = b[1] - a[1], ll = dx * dx + dz * dz || 1e-9;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = rect.x0 + (i + 0.5) * px, z = rect.z0 + (j + 0.5) * px;
      const s = ((x - a[0]) * dx + (z - a[1]) * dz) / ll, t = Math.max(0, Math.min(1, s));
      let d = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) - half;
      // a street ends square, so a side street never dents the far kerb of the road it joins
      if ((first && s < 0) || (last && s > 1)) d = Math.max(Math.abs((x - a[0]) * dz - (z - a[1]) * dx) / Math.sqrt(ll) - half, (s < 0 ? -s : s - 1) * Math.sqrt(ll));
      if (d > 13.9) continue;
      const k = j * n + i, q = k * 4;
      if (owner[k] === id) { if (d < data[q]) data[q] = d; continue; }
      if (d < data[q]) { data[q + 3] = data[q]; data[q] = d; data[q + 1] = half; data[q + 2] = axis; owner[k] = id; }
      else if (d < data[q + 3]) data[q + 3] = d;
    }
  };
  for (const s of streets) if (s.kind !== "bridge") for (let i = 1; i < s.pts.length; i++) splat(s.id, s.pts[i - 1], s.pts[i], s.half, s.axis, i === 1, i === s.pts.length - 1);
  roads.forEach((r, k) => {
    const l = lineOf(r), id = 1000 + k;
    for (let i = 3; i < l.length + 2; i += 3) splat(id, l[i - 3], l[Math.min(i, l.length - 1)], r.widthM / 2, Math.abs(l[l.length - 1][0] - l[0][0]) > Math.abs(l[l.length - 1][1] - l[0][1]) ? 0 : 1);
    if (r.endRadiusM) { const e = l[l.length - 1]; splat(id, e, [e[0] + 0.01, e[1]], r.endRadiusM, 2); }
  });
  // round the kerb at every corner
  for (let k = 0; k < n * n; k++) {
    const a = data[k * 4], b = data[k * 4 + 3], r = 5.5;
    if (a < r && b < r) data[k * 4] = Math.min(a, r - Math.hypot(r - a, r - b));
  }
  const at = (x: number, z: number) => {
    const i = Math.floor((x - rect.x0) / px), j = Math.floor((z - rect.z0) / px);
    return i < 0 || j < 0 || i >= n || j >= n ? FAR : data[(j * n + i) * 4];
  };
  return { rect, n, data, at };
}

export function roadTexture(f: RoadField) {
  const h = new Uint16Array(f.data.length), to = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < h.length; i++) h[i] = to(f.data[i]);
  const t = new THREE.DataTexture(h, f.n, f.n, THREE.RGBAFormat, THREE.HalfFloatType);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Soft masks at low resolution: r paved city, g woods, b shore distance (-60..120 m to 0..1), a spare. */
export function maskTexture(g: Ground, rect: MapRect, n: number, woods: (x: number, z: number) => number) {
  const d = new Uint8Array(n * n * 4), px = rect.size / n;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = rect.x0 + (i + 0.5) * px, z = rect.z0 + (j + 0.5) * px, [u, v] = g.frame.toUV(x, z), k = (j * n + i) * 4;
    d[k] = 255 * smooth(0.1, 0.42, g.density(u, v));
    d[k + 1] = 255 * woods(x, z);
    d[k + 2] = 255 * Math.max(0, Math.min(1, (g.coast(u, v) + 60) / 180));
    d[k + 3] = 255;
  }
  const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** A canvas laid over the ground, drawn in world metres. */
export function paintCanvas(rect: MapRect, n: number) {
  const c = document.createElement("canvas");
  c.width = c.height = n;
  const g = c.getContext("2d")!;
  const k = n / rect.size;
  g.setTransform(k, 0, 0, k, -rect.x0 * k, -rect.z0 * k);
  const texture = () => {
    const t = new THREE.CanvasTexture(c);
    t.flipY = false;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    return t;
  };
  return { g, texture, scale: k };
}

let shadeSprite: HTMLCanvasElement | null = null;
/** Soft darkness under and around something standing on the ground: a w x d box with blurred edges. */
export function drawShade(g: CanvasRenderingContext2D, x: number, z: number, rot: number, w: number, d: number, alpha: number) {
  if (!shadeSprite) {
    const c = shadeSprite = document.createElement("canvas");
    c.width = c.height = 64;
    const s = c.getContext("2d")!, img = s.createImageData(64, 64);
    const edge = (i: number) => smooth(0, 20, Math.min(i, 63 - i));
    for (let j = 0; j < 64; j++) for (let i = 0; i < 64; i++) img.data.set([18, 22, 15, 255 * edge(i) * edge(j)], (j * 64 + i) * 4);
    s.putImageData(img, 0, 0);
  }
  g.save();
  g.translate(x, z);
  g.rotate(-rot);
  g.globalAlpha = alpha;
  g.drawImage(shadeSprite, -w / 2, -d / 2, w, d);
  g.restore();
}

/** Where trees grow thick: groves between the houses, woods on the hills. 0..1 */
export function makeWoods(g: Ground) {
  const { hu, hv } = g.frame;
  return (x: number, z: number) => {
    const [u, v] = g.frame.toUV(x, z);
    const inland = Math.max(smooth(-hv - 300, -hv - 620, v), smooth(hu + 480, hu + 820, u));
    const n = fbm(x * 0.0065 + 11, z * 0.0065 + 4, 3);
    const hill = inland * smooth(0.34, 0.56, n + inland * 0.16);
    const isle = v > hv + 1250 || u < -hu - 700 ? smooth(0.3, 0.5, n) : 0;
    return Math.max(hill, isle) * smooth(20, 90, g.coast(u, v));
  };
}
