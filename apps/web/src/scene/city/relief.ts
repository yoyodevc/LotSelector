// The mountains are real ones: a 21 km square of the Zambales range in Luzon, its shape from the Copernicus elevation
// model and its colours from a Sentinel-2 satellite photo with the sunlight taken out (see docs/3D_PERF.md for sources).
// This file reads the shape, works out where ridges stand in the light, and shades the far land with it.
import * as THREE from "three";
import type { CityFrame } from "./frame";
import type { Ground } from "../ground";

const N = 384, SIZE = 16000; // samples, and how many metres of our world the square covers
/** Height 0..1 at a place in the city's frame. */
export type Relief = (u: number, v: number) => number;

const url = (f: string) => `${import.meta.env?.BASE_URL ?? "/"}scene/${f}`;
let loading: Promise<Relief | null> | null = null;
/** The shape of the mountains, or null when the file cannot be had: the land then falls back to computed hills. */
export function loadRelief() {
  return (loading ??= (async () => {
    try {
      const res = await fetch(url("relief.png"));
      if (!res.ok) throw new Error(String(res.status));
      const img = await createImageBitmap(await res.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
      const c = document.createElement("canvas");
      c.width = c.height = N;
      const g = c.getContext("2d", { willReadFrequently: true })!;
      g.drawImage(img, 0, 0);
      return makeRelief(g.getImageData(0, 0, N, N).data);
    } catch {
      return null;
    }
  })());
}

// turned so the highest ridges stand across the bay and the low valley lies behind the site
const A = Math.SQRT1_2;
const toTile = (u: number, v: number): [number, number] => [((v - u) * A) / SIZE + 0.5, ((v + u) * A) / SIZE + 0.5];

export function makeRelief(d: ArrayLike<number>): Relief {
  const h = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) h[i] = (d[i * 4] * 256 + d[i * 4 + 1]) / 1018;
  return (u, v) => {
    const [a, b] = toTile(u, v), x = Math.min(N - 1.001, Math.max(0, a * N - 0.5)), y = Math.min(N - 1.001, Math.max(0, b * N - 0.5));
    const i = Math.floor(x), j = Math.floor(y), s = x - i, t = y - j, k = j * N + i;
    return (h[k] * (1 - s) + h[k + 1] * s) * (1 - t) + (h[k + N] * (1 - s) + h[k + N + 1] * s) * t;
  };
}

/** The finished land out to the horizon on an even grid, with its slopes, shelter and sunlight in one texture. */
export interface FarField { n: number; x0: number; z0: number; px: number; h: Float32Array; texture: THREE.DataTexture; at(x: number, z: number): number; light(dir: THREE.Vector3): void }

export function makeFarField(g: Ground, n: number): FarField {
  const size = SIZE + 500, px = size / n, x0 = g.cx - size / 2, z0 = g.cz - size / 2;
  const h = new Float32Array(n * n), data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) h[j * n + i] = g.heightAt(x0 + (i + 0.5) * px, z0 + (j + 0.5) * px);
  // how deep a place lies below the land around it: valleys see less of the sky
  const blur = (src: Float32Array, r: number) => {
    const out = new Float32Array(n * n), tmp = new Float32Array(n * n);
    for (let j = 0; j < n; j++) { let s = 0; for (let i = -r; i < n; i++) { s += src[j * n + Math.min(n - 1, i + r)]; if (i - r - 1 >= -r) s -= src[j * n + Math.max(0, i - r - 1)]; if (i >= 0) tmp[j * n + i] = s / Math.min(2 * r + 1, i + r + 1); } }
    for (let i = 0; i < n; i++) { let s = 0; for (let j = -r; j < n; j++) { s += tmp[Math.min(n - 1, j + r) * n + i]; if (j - r - 1 >= -r) s -= tmp[Math.max(0, j - r - 1) * n + i]; if (j >= 0) out[j * n + i] = s / Math.min(2 * r + 1, j + r + 1); } }
    return out;
  };
  const near = blur(h, Math.max(1, Math.round(110 / px))), wide = blur(near, Math.round(420 / px));
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, a = h[j * n + Math.max(0, i - 1)], b = h[j * n + Math.min(n - 1, i + 1)], c = h[Math.max(0, j - 1) * n + i], d = h[Math.min(n - 1, j + 1) * n + i];
    const nx = ((a - b) / (2 * px)) * 1.5, nz = ((c - d) / (2 * px)) * 1.5, // the land is lower than life, its light is not
       l = Math.hypot(nx, 1, nz);
    const open = 1 + Math.min(0.18, Math.max(-0.5, (h[k] - near[k]) / 45)) + Math.min(0.14, Math.max(-0.35, (h[k] - wide[k]) / 420));
    data.set([128 + (nx / l) * 127, 128 + (nz / l) * 127, Math.min(255, Math.max(40, open * 190)), 255], k * 4);
  }
  const texture = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  const top = new Float32Array(n * n);
  let last = "";
  return {
    n, x0, z0, px, h, texture,
    at(x, z) {
      const fx = Math.min(n - 1.001, Math.max(0, (x - x0) / px - 0.5)), fz = Math.min(n - 1.001, Math.max(0, (z - z0) / px - 0.5)), i = Math.floor(fx), j = Math.floor(fz), s = fx - i, t = fz - j, k = j * n + i;
      return (h[k] * (1 - s) + h[k + 1] * s) * (1 - t) + (h[k + n] * (1 - s) + h[k + n + 1] * s) * t;
    },
    /** One sweep away from the sun: each place learns how high the shadow passes over it. */
    light(dir) {
      const key = `${dir.x.toFixed(3)},${dir.y.toFixed(3)},${dir.z.toFixed(3)}`;
      if (key === last) return;
      last = key;
      const flat = Math.hypot(dir.x, dir.z) || 1e-3, dx = dir.x / flat, dz = dir.z / flat, fall = dir.y / flat;
      const alongX = Math.abs(dx) >= Math.abs(dz), main = alongX ? dx : dz, side = (alongX ? dz : dx) / Math.abs(main), sgn = Math.sign(main), drop = (px / Math.abs(main)) * fall;
      for (let q = 0; q < n; q++) {
        const p = sgn > 0 ? n - 1 - q : q, from = p + sgn;
        for (let s = 0; s < n; s++) {
          const k = alongX ? s * n + p : p * n + s;
          let y = -1e4;
          if (from >= 0 && from < n) {
            const f = Math.min(n - 1.001, Math.max(0, s + side)), i = Math.floor(f), t = f - i;
            const a = alongX ? i * n + from : from * n + i, b = alongX ? a + n : a + 1;
            y = Math.max(top[a], h[a]) * (1 - t) + Math.max(top[b], h[b]) * t - drop;
          }
          top[k] = y;
          const lit = (h[k] - y) / 26 + 0.5;
          data[k * 4 + 3] = lit <= 0 ? 0 : lit >= 1 ? 255 : lit * lit * (3 - 2 * lit) * 255;
        }
      }
      texture.needsUpdate = true;
    },
  };
}

/** Values the far land's shaders share. The photo arrives a moment later and fades nothing: until then its average colour stands in. */
export function reliefUniforms(field: FarField, f: CityFrame, small: boolean, done: () => void) {
  const grey = new THREE.DataTexture(new Uint8Array([98, 116, 88, 255]), 1, 1);
  grey.colorSpace = THREE.SRGBColorSpace;
  grey.needsUpdate = true;
  // world x, z to a place in the photo
  const o = toTile(...f.toUV(0, 0)), ax = toTile(...f.toUV(1, 0)), az = toTile(...f.toUV(0, 1));
  const uniforms = {
    tPhoto: { value: grey as THREE.Texture }, tRelief: { value: field.texture as THREE.Texture },
    uPhotoM: { value: new THREE.Vector4(ax[0] - o[0], az[0] - o[0], ax[1] - o[1], az[1] - o[1]) }, uPhotoO: { value: new THREE.Vector2(o[0], o[1]) },
    uField: { value: new THREE.Vector4(field.x0, field.z0, field.px * field.n, 0) },
  };
  let off = false;
  (async () => {
    try {
      const res = await fetch(url(small ? "mountains-small.webp" : "mountains.webp"));
      const img = await createImageBitmap(await res.blob());
      if (off) return img.close();
      const t = new THREE.Texture(img as any);
      t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = small ? 2 : 8;
      t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping;
      t.needsUpdate = true;
      uniforms.tPhoto.value = t;
      done();
    } catch { /* the average colour stays */ }
  })();
  return { uniforms, dispose: () => { off = true; grey.dispose(); uniforms.tPhoto.value.dispose(); field.texture.dispose(); } };
}

/** `farLand` returns the photo's colour; `reliefN` and `reliefSun` hold the slope and the sunlight there. */
export const RELIEF_PARS = /* glsl */ `
  uniform sampler2D tPhoto, tRelief; uniform vec4 uPhotoM, uField; uniform vec2 uPhotoO;
  float reliefSun = 1.0; vec3 reliefN = vec3(0.0, 1.0, 0.0); float reliefK = 0.0;
  vec3 farLand(vec2 p, vec3 fine) {
    vec4 f = texture2D(tRelief, (p - uField.xy) / uField.z);
    vec2 s = (f.xy - 0.502) * 2.008;
    reliefN = vec3(s.x, sqrt(max(0.05, 1.0 - dot(s, s))), s.y);
    reliefSun = f.a;
    vec3 c = texture2D(tPhoto, vec2(dot(uPhotoM.xy, p), dot(uPhotoM.zw, p)) + uPhotoO).rgb * 0.25;
    // single crowns and clearings, finer than the satellite could see
    return c * 1.5 * (0.62 + 0.76 * fine) * (f.b * 1.34);
  }`;
