// Procedural tree models, built once and drawn with instancing.
// Broadleaf (narra / mango-like): tapered trunk, a few limbs, a canopy of lumpy leaf clusters.
// Coconut palm: curved ringed trunk with drooping, folded fronds. Shrub: a low clump of leaf clusters.
// Every geometry carries vertex colours; instances add a small tint so no two trees look identical.
import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
const hash3 = (x: number, y: number, z: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
};
function noise3(x: number, y: number, z: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const f = (t: number) => t * t * (3 - 2 * t);
  const u = f(x - xi), v = f(y - yi), w = f(z - zi);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash3(xi + dx, yi + dy, zi + dz);
  return l(l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v), l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v), w);
}

/** Paint a geometry one colour (as a vertex colour attribute), dropping UVs so parts merge cleanly. */
function paint(g: THREE.BufferGeometry, color: THREE.Color | ((p: THREE.Vector3, n: THREE.Vector3) => THREE.Color)) {
  const geo = g.index ? g.toNonIndexed() : g;
  geo.deleteAttribute("uv");
  const pos = geo.attributes.position as THREE.BufferAttribute;
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const nor = geo.attributes.normal as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(nor, i);
    const c = typeof color === "function" ? color(p, n) : color;
    col.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return geo;
}

/** A lumpy leaf cluster: an icosphere pushed in and out by 3D noise, shaded lighter on top and darker inside. */
function leafCluster(r: number, center: THREE.Vector3, seed: number, base: THREE.Color, detail = 1) {
  // weld the icosphere first so the displaced cluster gets smooth, rounded shading instead of facets
  const ico = new THREE.IcosahedronGeometry(r, detail);
  ico.deleteAttribute("normal");
  ico.deleteAttribute("uv");
  const g = mergeVertices(ico);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = v.clone().normalize();
    const k = 0.72 + 0.5 * noise3(n.x * 2.6 + seed, n.y * 2.6, n.z * 2.6 - seed) + 0.12 * noise3(n.x * 7 + seed, n.y * 7, n.z * 7);
    v.copy(n.multiplyScalar(r * k));
    v.y *= 0.82; // clusters are a little flatter than tall
    pos.setXYZ(i, v.x + center.x, v.y + center.y, v.z + center.z);
  }
  g.computeVertexNormals();
  const light = base.clone().offsetHSL(0.01, 0.02, 0.1), dark = base.clone().offsetHSL(-0.01, 0, -0.1);
  return paint(g, (p, n) => {
    const top = THREE.MathUtils.clamp(n.y * 0.5 + 0.5, 0, 1);
    const speck = noise3(p.x * 1.7, p.y * 1.7, p.z * 1.7);
    return dark.clone().lerp(light, top * 0.8 + speck * 0.25);
  });
}

function branch(from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number, color: THREE.Color) {
  const len = from.distanceTo(to);
  const g = new THREE.CylinderGeometry(r1, r0, len, 7, 1);
  g.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
  g.applyQuaternion(q);
  g.translate(from.x, from.y, from.z);
  return paint(g, (p) => color.clone().offsetHSL(0, 0, (noise3(p.x * 3, p.y * 6, p.z * 3) - 0.5) * 0.08));
}

/** Broadleaf tree about 8-9 m tall, origin at the base of the trunk. */
export function broadleafGeometry(seed = 1) {
  const r = rng(seed);
  const bark = new THREE.Color("#5b4636"), leaf = new THREE.Color("#3f6b2e");
  const parts: THREE.BufferGeometry[] = [];
  const top = new THREE.Vector3(0.15, 3.4, -0.1);
  parts.push(branch(new THREE.Vector3(0, -0.2, 0), top, 0.38, 0.26, bark));
  const tips: THREE.Vector3[] = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + r() * 0.8;
    const tip = new THREE.Vector3(Math.cos(a) * (1.6 + r()), 5.2 + r() * 1.3, Math.sin(a) * (1.6 + r()));
    parts.push(branch(top, tip, 0.22, 0.09, bark));
    tips.push(tip);
  }
  // canopy: one big crown cluster plus one per limb, overlapping
  parts.push(leafCluster(2.6, new THREE.Vector3(0.1, 6.6, 0), r() * 10, leaf, 2));
  tips.forEach((t, i) => parts.push(leafCluster(1.7 + r() * 0.6, t.clone().add(new THREE.Vector3(0, 0.5, 0)), i * 3.1 + r() * 10, leaf.clone().offsetHSL((r() - 0.5) * 0.03, 0, (r() - 0.5) * 0.06))));
  for (let i = 0; i < 3; i++) {
    const a = r() * Math.PI * 2;
    parts.push(leafCluster(1.4 + r() * 0.5, new THREE.Vector3(Math.cos(a) * 1.4, 7.6 + r() * 0.8, Math.sin(a) * 1.4), 40 + i + r() * 10, leaf));
  }
  const g = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  return g;
}

/** Low garden shrub, about 1.2 m. */
export function shrubGeometry(seed = 5) {
  const r = rng(seed);
  const leaf = new THREE.Color("#4a7a33");
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const a = r() * Math.PI * 2, d = r() * 0.5;
    parts.push(leafCluster(0.55 + r() * 0.3, new THREE.Vector3(Math.cos(a) * d, 0.45 + r() * 0.3, Math.sin(a) * d), i * 7 + r() * 9, leaf));
  }
  const g = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  return g;
}

/** Coconut palm about 10 m: returns trunk (single-sided) and fronds (double-sided, separate material). */
export function palmGeometry(seed = 3) {
  const r = rng(seed);
  // trunk follows a gentle curve, built from short ringed segments
  const lean = new THREE.Vector3(1.4 + r() * 0.6, 0, 0.4 * (r() - 0.5));
  const H = 9.5, segs = 12;
  const at = (t: number) => new THREE.Vector3(lean.x * t * t, H * t, lean.z * t * t);
  const trunk: THREE.BufferGeometry[] = [];
  for (let i = 0; i < segs; i++) {
    const a = at(i / segs), b = at((i + 1) / segs);
    const ring = i % 2 ? new THREE.Color("#8a7660") : new THREE.Color("#7a6753");
    trunk.push(branch(a, b, 0.28 - i * 0.008, 0.26 - i * 0.008, ring));
  }
  const crown = at(1);
  trunk.push(paint(new THREE.SphereGeometry(0.42, 8, 6).translate(crown.x, crown.y, crown.z), new THREE.Color("#5f5a32")));
  // fronds: folded strips that arc out and droop, leaflets suggested by a saw-tooth edge
  const fronds: THREE.BufferGeometry[] = [];
  const nF = 11;
  for (let f = 0; f < nF; f++) {
    const yaw = (f / nF) * Math.PI * 2 + r() * 0.3;
    const up = 0.35 - (f % 3) * 0.28 + r() * 0.15; // some fronds rise, some hang
    const L = 4.2 + r() * 1.2, S = 10;
    const pos: number[] = [], col: number[] = [];
    const dir = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw)), side = new THREE.Vector3(-dir.z, 0, dir.x);
    const pt = (t: number) => crown.clone().add(dir.clone().multiplyScalar(L * t)).add(new THREE.Vector3(0, L * (up * t - 0.75 * t * t), 0));
    for (let i = 0; i < S; i++) {
      const t0 = i / S, t1 = (i + 1) / S;
      const p0 = pt(t0), p1 = pt(t1);
      const w0 = 0.9 * Math.sin(Math.PI * Math.min(1, t0 * 1.15 + 0.08)), w1 = 0.9 * Math.sin(Math.PI * Math.min(1, t1 * 1.15 + 0.08));
      const fold = new THREE.Vector3(0, -0.22, 0);
      for (const s of [1, -1]) {
        const e0 = p0.clone().add(side.clone().multiplyScalar(w0 * s)).add(fold), e1 = p1.clone().add(side.clone().multiplyScalar(w1 * 0.7 * s)).add(fold);
        pos.push(p0.x, p0.y, p0.z, e0.x, e0.y, e0.z, p1.x, p1.y, p1.z);
        pos.push(p1.x, p1.y, p1.z, e0.x, e0.y, e0.z, e1.x, e1.y, e1.z);
        const g = new THREE.Color("#4f7d2c").offsetHSL(0.01 * (r() - 0.5), 0, (t0 - 0.5) * 0.12 + (r() - 0.5) * 0.04);
        const tip = g.clone().offsetHSL(0.02, -0.05, 0.08);
        for (let k = 0; k < 6; k++) { const c = k === 1 || k === 4 || k === 5 ? tip : g; col.push(c.r, c.g, c.b); }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    fronds.push(geo);
  }
  const t = mergeGeometries(trunk)!, fr = mergeGeometries(fronds)!;
  [...trunk, ...fronds].forEach((p) => p.dispose());
  return { trunk: t, fronds: fr };
}

/** Wind: sway grows with height above the trunk, phase varies per instance. Added to a standard material. */
export function addWind(m: THREE.MeshStandardMaterial, uTime: { value: number }, strength = 0.06, from = 3) {
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = uTime;
    s.vertexShader = "uniform float uTime;\n" + s.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
       float hgt = max(position.y - ${from.toFixed(1)}, 0.0);
       float ph = uTime * 1.1 + (instanceMatrix[3].x * 0.13 + instanceMatrix[3].z * 0.17);
       float sw = (sin(ph) + 0.4 * sin(ph * 2.7 + 1.3)) * ${strength.toFixed(3)} * hgt;
       transformed.x += sw; transformed.z += sw * 0.5;`,
    );
  };
  return m;
}
