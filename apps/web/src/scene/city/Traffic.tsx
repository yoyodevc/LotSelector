// Cars: the ones on the move, which follow the streets, and the ones parked in driveways and car parks.
// All share one model per kind; the shader paints the body in each car's own colour and lights the lamps at night.
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { ATM, TIME, withAtmosphere } from "../atmos";
import { rng } from "../ground";
import type { P, SceneRoad } from "../geo";
import { lineOf } from "../geo";
import type { CityPlan, Parked } from "./plan";

enum Part { paint, glass, tyre, head, tail, trim }
const PAINTS = ["#f2f2f0", "#23262b", "#8d949b", "#b3262a", "#274b7a", "#d8d3c6", "#5b6066", "#2f6e5b"].map((c) => new THREE.Color(c));

/** Cross sections along the car (z, half width, height of the sill and of the top), joined into a body. */
function carGeometry(kind: number) {
  const pos: number[] = [], nor: number[] = [], part: number[] = [];
  const quad = (p: Part, a: number[], b: number[], c: number[], d: number[]) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(n[0], n[1], n[2]) || 1;
    for (const q of [a, b, c, a, c, d]) { pos.push(...q); nor.push(n[0] / l, n[1] / l, n[2] / l); part.push(p); }
  };
  const box = (p: Part, x: number, y: number, z: number, w: number, h: number, d: number, inset = 0, insetZ = inset) => {
    const X = w / 2, Z = d / 2, x1 = X - inset, z1 = Z - insetZ, y1 = y + h;
    const b = [[x - X, y, z + Z], [x + X, y, z + Z], [x + X, y, z - Z], [x - X, y, z - Z]], t = [[x - x1, y1, z + z1], [x + x1, y1, z + z1], [x + x1, y1, z - z1], [x - x1, y1, z - z1]];
    for (let i = 0; i < 4; i++) quad(p, b[i], b[(i + 1) % 4], t[(i + 1) % 4], t[i]);
    quad(p, t[0], t[1], t[2], t[3]);
  };
  const wheels = (w: number, front: number, back: number, r: number) => { for (const s of [1, -1]) for (const z of [front, back]) box(Part.tyre, (s * w) / 2 - s * 0.1, 0, z, 0.24, r * 2, r * 2, 0, 0.14); };
  const lamps = (w: number, front: number, back: number, y: number) => { for (const s of [1, -1]) { box(Part.head, s * (w / 2 - 0.26), y, front, 0.36, 0.16, 0.06); box(Part.tail, s * (w / 2 - 0.22), y + 0.06, back, 0.32, 0.18, 0.06); } };
  if (kind === 0) { // saloon
    box(Part.paint, 0, 0.28, 0, 1.8, 0.56, 4.4, 0.06, 0.1); box(Part.glass, 0, 0.84, -0.22, 1.62, 0.5, 2.5, 0.2, 0.62); box(Part.paint, 0, 1.335, -0.26, 1.24, 0.05, 1.3, 0.04);
    wheels(1.8, 1.36, -1.36, 0.32); lamps(1.8, 2.17, -2.17, 0.58);
  } else if (kind === 1) { // van or SUV
    box(Part.paint, 0, 0.34, 0, 1.88, 0.72, 4.6, 0.05, 0.08); box(Part.glass, 0, 1.06, -0.35, 1.74, 0.58, 3.4, 0.14, 0.4); box(Part.paint, 0, 1.635, -0.35, 1.48, 0.07, 2.6, 0.05);
    wheels(1.88, 1.42, -1.42, 0.36); lamps(1.88, 2.29, -2.29, 0.72);
  } else if (kind === 2) { // jeepney
    box(Part.paint, 0, 0.42, 2.1, 1.7, 0.78, 1.5, 0.08, 0.12); box(Part.trim, 0, 0.5, 2.9, 1.3, 0.56, 0.08); box(Part.paint, 0, 0.42, -1.0, 2.0, 0.86, 4.9, 0.02);
    box(Part.glass, 0, 1.28, -0.95, 1.94, 0.62, 4.7, 0.03, 0.12); box(Part.trim, 0, 1.9, -0.95, 2.1, 0.13, 5.0, 0.08); box(Part.paint, 0, 2.03, -1.4, 1.5, 0.16, 3.2, 0.1); box(Part.trim, 0, 0.9, -1.0, 2.04, 0.1, 4.92);
    wheels(2.0, 2.0, -2.4, 0.4); lamps(1.8, 2.88, -3.47, 0.78);
  } else { // bus
    box(Part.paint, 0, 0.42, 0, 2.5, 1.1, 11, 0.02); box(Part.glass, 0, 1.52, 0, 2.48, 0.95, 10.9, 0.03); box(Part.paint, 0, 2.47, 0, 2.46, 0.45, 10.8, 0.12); wheels(2.5, 3.5, -3.3, 0.48); lamps(2.5, 5.5, -5.5, 0.8);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("aPart", new THREE.Float32BufferAttribute(part, 1));
  return g;
}

function carMaterial(moving: boolean) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.1 });
  m.onBeforeCompile = (s) => {
    withAtmosphere(s);
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float aPart; varying float vPart; varying vec3 vPaint;")
      // the colour belongs to the paint only, so it is read here and not multiplied over the whole car
      .replace("#include <color_vertex>", "vPart = aPart; vPaint = instanceColor;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform float uNight; varying float vPart; varying vec3 vPaint;")
      .replace("#include <color_fragment>", `
        float part = floor(vPart + 0.5);
        diffuseColor.rgb = part < 0.5 ? vPaint : part < 1.5 ? vec3(0.03, 0.04, 0.05) : part < 2.5 ? vec3(0.02) : part < 3.5 ? vec3(0.85) : part < 4.5 ? vec3(0.42, 0.02, 0.02) : vec3(0.62, 0.63, 0.65);`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = part < 0.5 ? 0.32 : part < 1.5 ? 0.06 : part < 2.5 ? 0.95 : 0.3;")
      .replace("#include <emissivemap_fragment>", moving
        ? "totalEmissiveRadiance += (part > 2.5 && part < 3.5 ? vec3(1.0, 0.92, 0.76) * 7.0 : part > 3.5 && part < 4.5 ? vec3(1.0, 0.05, 0.02) * 3.2 : vec3(0.0)) * uNight;"
        : "");
  };
  return m;
}

/** Light thrown on the road ahead, and a halo at each end that keeps a car visible as two dots a kilometre away. */
function beamGeometry() {
  const g = new THREE.BufferGeometry(), pos: number[] = [], uv: number[] = [], kind: number[] = [];
  const quad = (p: number[][], u: number[][], k: number) => { for (const i of [0, 1, 2, 0, 2, 3]) { pos.push(...p[i]); uv.push(...u[i]); kind.push(k); } };
  quad([[-1.0, 0.09, 1.9], [1.0, 0.09, 1.9], [3.2, 0.12, 17], [-3.2, 0.12, 17]], [[0, 0], [1, 0], [1, 1], [0, 1]], 0);
  for (const k of [1, 2]) quad([[0, 0.7, k === 1 ? 2.3 : -2.3], [0, 0.7, k === 1 ? 2.3 : -2.3], [0, 0.7, k === 1 ? 2.3 : -2.3], [0, 0.7, k === 1 ? 2.3 : -2.3]], [[0, 0], [1, 0], [1, 1], [0, 1]], k);
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("aKind", new THREE.Float32BufferAttribute(kind, 1));
  return g;
}
const beamMaterial = () => new THREE.ShaderMaterial({
  uniforms: { ...ATM }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide,
  vertexShader: `attribute float aKind; varying vec2 vUv; varying float vKind; varying float vFace;
    void main() {
      vUv = uv; vKind = aKind;
      mat4 m = modelMatrix * instanceMatrix; vec4 w = m * vec4(position, 1.0);
      vec3 fwd = normalize((m * vec4(0.0, 0.0, 1.0, 0.0)).xyz), eye = normalize(cameraPosition - w.xyz);
      vFace = aKind < 0.5 ? 1.0 : smoothstep(0.05, 0.6, dot(fwd, eye) * (aKind < 1.5 ? 1.0 : -1.0));
      gl_Position = projectionMatrix * viewMatrix * w;
      if (aKind > 0.5) gl_Position.xy += (uv - 0.5) * vec2(projectionMatrix[0][0], projectionMatrix[1][1]) * max(1.7, gl_Position.w * 0.0075);
    }`,
  fragmentShader: `uniform float uNight; varying vec2 vUv; varying float vKind; varying float vFace;
    void main() {
      vec3 c;
      if (vKind < 0.5) { float x = (vUv.x - 0.5) * 2.0; c = vec3(1.0, 0.86, 0.62) * (1.0 - x * x) * (1.0 - vUv.y) * smoothstep(0.0, 0.12, vUv.y) * 0.34; }
      else { float d = length(vUv - 0.5) * 2.0; c = (vKind < 1.5 ? vec3(1.0, 0.90, 0.70) * 0.85 : vec3(1.0, 0.09, 0.04) * 0.75) * exp(-d * d * 5.5) * (1.0 - smoothstep(0.8, 1.0, d)); }
      gl_FragColor = vec4(c * vFace * uNight, 1.0);
    }`,
});

interface Lane { pts: Float32Array; len: number; step: number }
/** Even steps along a street with the height of the ground, so a car's place is one lookup. */
function lane(line: P[], heightAt: (x: number, z: number) => number, lift?: (t: number) => number): Lane {
  const cum = [0];
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const len = cum[cum.length - 1], n = Math.max(2, Math.round(len / 5) + 1), step = len / (n - 1), pts = new Float32Array(n * 3);
  let k = 1;
  for (let i = 0; i < n; i++) {
    const s = i * step;
    while (k < line.length - 1 && cum[k] < s) k++;
    const t = Math.min(1, Math.max(0, (s - cum[k - 1]) / (cum[k] - cum[k - 1] || 1)));
    const x = line[k - 1][0] + (line[k][0] - line[k - 1][0]) * t, z = line[k - 1][1] + (line[k][1] - line[k - 1][1]) * t;
    pts.set([x, lift ? lift(s / len) : heightAt(x, z), z], i * 3);
  }
  return { pts, len, step };
}

function ParkedCars({ list, geometries, material }: { list: Parked[]; geometries: THREE.BufferGeometry[]; material: THREE.Material }) {
  const meshes = useMemo(() => [0, 1, 2].map((k) => {
    const own = list.filter((c) => c.kind === k), m = new THREE.InstancedMesh(geometries[k], material, Math.max(1, own.length)), o = new THREE.Object3D();
    own.forEach((c, i) => { o.position.set(c.x, c.y + 0.03, c.z); o.rotation.y = c.rot; o.updateMatrix(); m.setMatrixAt(i, o.matrix); m.setColorAt(i, PAINTS[c.color]); });
    m.count = own.length; m.castShadow = m.receiveShadow = true; m.raycast = () => {};
    m.computeBoundingSphere();
    return m;
  }), [list, geometries, material]);
  useEffect(() => () => { for (const m of meshes) m.dispose(); }, [meshes]);
  return <>{meshes.map((m, i) => (m.count ? <primitive key={i} object={m} /> : null))}</>;
}

interface Car { lane: Lane; dir: 1 | -1; off: number; s: number; v: number; kind: number; color: number }

export function Traffic({ plan, parked, roads, heightAt, sea, count }: { plan: CityPlan; parked: Parked[]; roads: SceneRoad[]; heightAt: (x: number, z: number) => number; sea: number; count: number }) {
  const geometries = useMemo(() => [0, 1, 2, 3].map(carGeometry), []);
  const materials = useMemo(() => ({ parked: carMaterial(false), moving: carMaterial(true), beam: beamMaterial(), beams: beamGeometry() }), []);
  useEffect(() => () => { geometries.forEach((g) => g.dispose()); Object.values(materials).forEach((m) => m.dispose()); }, [geometries, materials]);

  const cars = useMemo(() => {
    const r = rng(99), out: Car[] = [], lanes: { l: Lane; offs: number[]; w: number; v: number }[] = [];
    for (const s of plan.net.streets) {
      const deck = s.deck, l = lane(s.pts, heightAt, deck ? (t) => { const k = t * (deck.length - 1), i = Math.min(deck.length - 2, Math.floor(k)); return Math.max(sea + deck[i] + (deck[i + 1] - deck[i]) * (k - i), heightAt(...s.pts[Math.round(k)]) + 0.35) + 0.05; } : undefined);
      if (l.len < 90) continue;
      const offs = s.kind === "boulevard" ? [4.6, 8.7] : s.kind === "avenue" || s.kind === "shore" || s.kind === "bridge" ? [1.8, 4.9] : [2.1];
      lanes.push({ l, offs, w: l.len * (s.kind === "boulevard" ? 4 : s.kind === "bridge" ? 2.4 : s.kind === "local" ? 0.55 : 2), v: s.kind === "local" ? 7 : s.kind === "bridge" ? 17 : 11 });
    }
    // now and then somebody drives through the subdivision
    for (const q of roads) if (!q.endRadiusM) lanes.push({ l: lane(lineOf(q), heightAt), offs: [q.widthM / 4], w: -2, v: 5.5 });
    const total = lanes.reduce((a, b) => a + Math.max(0, b.w), 0);
    for (const q of lanes) {
      const n = q.w < 0 ? -q.w : Math.max(q.w > 0 && r() < (count * q.w) / total ? 1 : 0, Math.round((count * q.w) / total));
      for (let i = 0; i < n; i++) {
        const k = r();
        out.push({ lane: q.l, dir: i % 2 ? 1 : -1, off: q.offs[Math.floor(r() * q.offs.length)], s: ((i + r() * 0.7) / n) * q.l.len, v: q.v * (0.92 + r() * 0.16), kind: k < 0.52 ? 0 : k < 0.84 ? 1 : k < 0.95 || q.v < 8 ? 2 : 3, color: Math.floor(r() * PAINTS.length) });
      }
    }
    return out.sort((a, b) => a.kind - b.kind);
  }, [plan, roads, heightAt, sea, count]);

  const meshes = useMemo(() => {
    const byKind = [0, 1, 2, 3].map((k) => cars.filter((c) => c.kind === k));
    const bodies = byKind.map((list, k) => {
      const m = new THREE.InstancedMesh(geometries[k], materials.moving, Math.max(1, list.length));
      list.forEach((c, i) => m.setColorAt(i, PAINTS[c.color]));
      m.count = list.length; m.frustumCulled = false; m.receiveShadow = true; m.raycast = () => {};
      return m;
    });
    const beams = new THREE.InstancedMesh(materials.beams, materials.beam, Math.max(1, cars.length));
    beams.count = cars.length; beams.frustumCulled = false; beams.raycast = () => {}; beams.renderOrder = 6;
    return { bodies, beams, byKind };
  }, [cars, geometries, materials]);
  useEffect(() => () => { meshes.bodies.forEach((m) => m.dispose()); meshes.beams.dispose(); }, [meshes]);

  const m4 = useMemo(() => new THREE.Matrix4(), []);
  const place = (t: number) => {
    let n = 0;
    meshes.byKind.forEach((list, k) => {
      const body = meshes.bodies[k];
      list.forEach((c, i) => {
        const { pts, len, step } = c.lane, s = (((c.s + c.v * t * c.dir) % len) + len) % len, f = s / step, a = Math.min(pts.length / 3 - 2, Math.floor(f)), u = f - a, q = a * 3;
        const dx = pts[q + 3] - pts[q], dy = pts[q + 4] - pts[q + 1], dz = pts[q + 5] - pts[q + 2], l = Math.hypot(dx, dy, dz) || 1, h = Math.hypot(dx, dz) || 1;
        const X = pts[q] + dx * u, Y = pts[q + 1] + dy * u, Z = pts[q + 2] + dz * u, d = c.dir;
        // forward, up and the right-hand side of the road
        const fx = (dx / l) * d, fy = (dy / l) * d, fz = (dz / l) * d, rx = (-dz / h) * d, rz = (dx / h) * d;
        const ux = -(fy * rz), uy = fx * rz * 1 - fz * rx, uz = fy * rx;
        // shrinks away in the last metres of a street, where it would otherwise blink out
        const e = Math.min(1, Math.min(s, len - s) / 9);
        // columns: local x is to the car's left, y up, z forward
        m4.set(-rx * e, ux * e, fx * e, X + rx * c.off, 0, uy * e, fy * e, Y + 0.05, -rz * e, uz * e, fz * e, Z + rz * c.off, 0, 0, 0, 1);
        body.setMatrixAt(i, m4);
        meshes.beams.setMatrixAt(n++, m4);
      });
      body.instanceMatrix.needsUpdate = true;
    });
    meshes.beams.instanceMatrix.needsUpdate = true;
  };
  useLayoutEffect(() => place(TIME.value), [meshes]); // eslint-disable-line react-hooks/exhaustive-deps
  const last = useRef(-1);
  useFrame(() => {
    meshes.beams.visible = ATM.uNight.value > 0.02;
    if (TIME.value !== last.current) { last.current = TIME.value; place(TIME.value); }
  });
  return (
    <group>
      <ParkedCars list={parked} geometries={geometries} material={materials.parked} />
      {meshes.bodies.map((m, i) => (m.count ? <primitive key={i} object={m} /> : null))}
      <primitive object={meshes.beams} />
    </group>
  );
}
