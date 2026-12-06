import { useEffect, useMemo } from "react";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Amenity, Road } from "../api";
import { smoothLine, normals, type P } from "./geo";
import { useStore } from "../store";
import { SKY } from "./glow";

type H = (x: number, z: number) => number;

/** Ribbon of half-width hw along a polyline, draped on the ground at height y above it. */
function ribbon(line: P[], ns: P[], hw: number, y: number, h: H, off = 0) {
  const pos: number[] = [], idx: number[] = [], uv: number[] = [], nor: number[] = [];
  let dist = 0;
  line.forEach((p, i) => {
    const n = ns[i];
    if (i) dist += Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]);
    const cx = p[0] + n[0] * off, cz = p[1] + n[1] * off;
    const gy = h(cx, cz) + y; // level across the width, like a real carriageway
    pos.push(cx + n[0] * hw, gy, cz + n[1] * hw, cx - n[0] * hw, gy, cz - n[1] * hw);
    uv.push(0, dist / 2.4, 1, dist / 2.4);
    nor.push(0, 1, 0, 0, 1, 0);
    if (i) {
      const a = (i - 1) * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  });
  // triangles must face up, or the two-sided material lights them from below and the road goes black
  if (idx.length >= 3) {
    const [a, b, c] = [idx[0] * 3, idx[1] * 3, idx[2] * 3];
    const up = (pos[b + 2] - pos[a + 2]) * (pos[c] - pos[a]) - (pos[b] - pos[a]) * (pos[c + 2] - pos[a + 2]);
    if (up < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

function ringGeom(c: P, r0: number, r1: number, y: number) {
  const g = new THREE.RingGeometry(r0, r1, 64);
  g.rotateX(-Math.PI / 2);
  g.translate(c[0], y, c[1]);
  return g;
}

function disc(c: P, r: number, y: number) {
  const g = new THREE.CircleGeometry(r, 48);
  g.rotateX(-Math.PI / 2);
  g.translate(c[0], y, c[1]);
  return g;
}

/** Concrete footpath: warm light grey slabs with a joint line and fine speckle, one slab per 2.4 m of length. */
function makePavementTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = "#d0cec4";
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 700; i++) {
    g.fillStyle = `rgba(${80 + (i % 7) * 12},${78 + (i % 5) * 12},${70 + (i % 3) * 12},0.10)`;
    g.fillRect((i * 37) % 128, (i * 53) % 128, 2, 2);
  }
  g.fillStyle = "rgba(70,66,58,0.55)";
  g.fillRect(0, 126, 128, 2); // joint across the path
  g.fillStyle = "rgba(255,255,255,0.35)";
  g.fillRect(0, 0, 128, 1);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const ASPHALT = "#55595c", CURB = "#e6e3da", PAINT = "#f1ecd2";

/** Geometry of one road, by material, so all roads together cost a handful of draw calls. */
function roadParts(road: Road, h: H) {
  const line = smoothLine(road.points, 1);
  const ns = normals(line);
  const hw = road.widthM / 2;
  const end = line[line.length - 1];
  const ey = h(end[0], end[1]);
  const walk = [ribbon(line, ns, hw + 3, 0.12, h)], curb = [ribbon(line, ns, hw + 0.25, 0.18, h)], asphalt = [ribbon(line, ns, hw, 0.24, h)];
  const paint = [ribbon(line, ns, 0.07, 0.27, h, hw - 0.5), ribbon(line, ns, 0.07, 0.27, h, -(hw - 0.5))];
  // dashed centre line on roads wide enough for two lanes: 3 m dash, 4 m gap
  if (road.widthM >= 6) {
    for (let i = 4; i < line.length - 7; i += 7) {
      if (road.endRadiusM && Math.hypot(line[i][0] - end[0], line[i][1] - end[1]) < road.endRadiusM + 2) continue;
      const seg = line.slice(i, i + 4);
      paint.push(ribbon(seg, normals(seg), 0.09, 0.27, h));
    }
  }
  let ring: THREE.BufferGeometry | null = null, island: THREE.BufferGeometry | null = null;
  if (road.endRadiusM) {
    ring = ringGeom(end, road.endRadiusM - 0.5, road.endRadiusM + 3, ey + 0.14);
    curb.push(disc(end, road.endRadiusM + 0.25, ey + 0.2));
    asphalt.push(disc(end, road.endRadiusM, ey + 0.26));
    paint.push(ringGeom(end, road.endRadiusM - 0.57, road.endRadiusM - 0.43, ey + 0.29));
    island = disc(end, road.endRadiusM * 0.32, ey + 0.32);
  }
  const label = line[Math.floor(line.length * (road.endRadiusM ? 0.55 : 0.12))];
  return { walk, curb, asphalt, paint, ring, island, label: [label[0], h(label[0], label[1]) + 0.4, label[1]] as [number, number, number] };
}

const WATER_VERT = /* glsl */ `
  varying vec3 vWorld;
  #include <fog_pars_vertex>
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const WATER_FRAG = /* glsl */ `
  uniform vec3 uHorizon; uniform vec3 uZenith; uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uNight;
  varying vec3 vWorld;
  #include <fog_pars_fragment>
  float wh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float wn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(wh(i), wh(i + vec2(1, 0)), f.x), mix(wh(i + vec2(0, 1)), wh(i + vec2(1, 1)), f.x), f.y); }
  void main() {
    // still water with a light breeze: the normal is tilted by two layers of noise
    vec2 p = vWorld.xz;
    float e = 0.15;
    float n0 = wn(p * 0.9) + 0.5 * wn(p * 2.7 + 7.0);
    float nx = wn((p + vec2(e, 0.0)) * 0.9) + 0.5 * wn((p + vec2(e, 0.0)) * 2.7 + 7.0);
    float nz = wn((p + vec2(0.0, e)) * 0.9) + 0.5 * wn((p + vec2(0.0, e)) * 2.7 + 7.0);
    vec3 n = normalize(vec3(-(nx - n0) / e * 0.08, 1.0, -(nz - n0) / e * 0.08));
    vec3 v = normalize(vWorld - cameraPosition);
    vec3 r = reflect(v, n);
    vec3 sky = mix(uHorizon, uZenith, pow(smoothstep(0.0, 0.6, max(r.y, 0.0)), 0.7));
    float fres = 0.04 + 0.96 * pow(1.0 - max(dot(-v, n), 0.0), 5.0);
    vec3 deep = mix(vec3(0.04, 0.16, 0.17), vec3(0.01, 0.03, 0.06), uNight);
    vec3 col = mix(deep, sky, clamp(fres * 1.35, 0.0, 1.0));
    float glint = pow(max(dot(r, normalize(uSunDir)), 0.0), 380.0) * smoothstep(-0.05, 0.05, uSunDir.y);
    col += uSunColor * glint * 6.0;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

/** A pond in the middle of the park that mirrors the sky: blue by day, gold at sunset, ink at night. */
function Pond({ polygon, h }: { polygon: P[]; h: H }) {
  const { water, bank } = useMemo(() => {
    const cx = polygon.reduce((t, p) => t + p[0], 0) / polygon.length;
    const cz = polygon.reduce((t, p) => t + p[1], 0) / polygon.length;
    const shape = (k: number) => {
      const s = new THREE.Shape();
      const pts = smoothLine([...polygon.map(([x, z]) => [cx + (x - cx) * k * 0.95, cz + (z - cz) * k * 0.8] as P), [cx + (polygon[0][0] - cx) * k * 0.95, cz + (polygon[0][1] - cz) * k * 0.8]], 2);
      pts.forEach(([x, z], i) => (i ? s.lineTo(x, -z) : s.moveTo(x, -z)));
      const g = new THREE.ShapeGeometry(s, 4);
      g.rotateX(-Math.PI / 2);
      return g;
    };
    const y = h(cx, cz);
    const water = shape(0.36); water.translate(0, y + 0.16, 0);
    const bank = shape(0.42); bank.translate(0, y + 0.13, 0);
    return { water, bank };
  }, [polygon, h]);
  const material = useMemo(() => new THREE.ShaderMaterial({ uniforms: { ...SKY, ...THREE.UniformsLib.fog }, vertexShader: WATER_VERT, fragmentShader: WATER_FRAG, fog: true }), []);
  useEffect(() => () => { water.dispose(); bank.dispose(); material.dispose(); }, [water, bank, material]);
  return (
    <group>
      <mesh geometry={bank} receiveShadow><meshStandardMaterial color="#cbbd98" roughness={1} polygonOffset polygonOffsetFactor={-3} polygonOffsetUnits={-3} /></mesh>
      <mesh geometry={water} material={material} />
    </group>
  );
}

function Park({ amenity, h }: { amenity: Amenity; h: H }) {
  const showLabels = useStore((s) => s.layers.labels);
  const { lawn, path, label } = useMemo(() => {
    const shape = new THREE.Shape();
    amenity.polygon.forEach(([x, z], i) => (i ? shape.lineTo(x, -z) : shape.moveTo(x, -z)));
    const lawn = new THREE.ShapeGeometry(shape);
    lawn.rotateX(-Math.PI / 2);
    const lp = lawn.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < lp.count; i++) lp.setY(i, h(lp.getX(i), lp.getZ(i)) + 0.1);
    lawn.computeVertexNormals();
    // a looping gravel path inset from the edge
    const cx = amenity.polygon.reduce((t, p) => t + p[0], 0) / amenity.polygon.length;
    const cz = amenity.polygon.reduce((t, p) => t + p[1], 0) / amenity.polygon.length;
    const ring = amenity.polygon.map(([x, z]) => [cx + (x - cx) * 0.72, cz + (z - cz) * 0.62] as P);
    const loop = smoothLine([...ring, ring[0]], 1);
    const path = ribbon(loop, normals(loop), 1.1, 0.16, h);
    return { lawn, path, label: [cx, h(cx, cz) + 1, cz] as [number, number, number] };
  }, [amenity, h]);
  return (
    <group>
      <mesh geometry={lawn} receiveShadow><meshStandardMaterial color="#8db866" roughness={1} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-1} /></mesh>
      <mesh geometry={path} receiveShadow><meshStandardMaterial color="#d8cdb2" roughness={1} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} /></mesh>
      {amenity.type === "park" && <Pond polygon={amenity.polygon as P[]} h={h} />}
      {showLabels && (
        <Html position={label} center zIndexRange={[2, 0]} style={{ pointerEvents: "none" }}>
          <div className="placename">{amenity.name}</div>
        </Html>
      )}
    </group>
  );
}

export function Streets({ roads, amenities, heightAt: h }: { roads: Road[]; amenities: Amenity[]; heightAt: H }) {
  const showLabels = useStore((s) => s.layers.labels);
  const pavement = useMemo(makePavementTexture, []);
  const m = useMemo(() => {
    const parts = roads.map((r) => roadParts(r, h));
    const join = (k: "walk" | "curb" | "asphalt" | "paint") => {
      const all = parts.flatMap((p) => p[k]);
      // discs and rings come without an index: flatten everything so the pieces merge
      const out = all.length ? mergeGeometries(all.map((g) => (g.index ? g.toNonIndexed() : g))) : null;
      return out;
    };
    const rings = parts.flatMap((p, i) => {
      if (!p.ring) return [];
      const t: THREE.Texture = pavement.clone();
      const n = Math.max(2, ((roads[i].endRadiusM ?? 0) * 2 + 6) / 2.4);
      t.repeat.set(n, n);
      t.needsUpdate = true;
      return [{ geometry: p.ring, map: t }];
    });
    const islands = parts.map((p) => p.island).filter((g): g is THREE.BufferGeometry => !!g);
    return { walk: join("walk"), curb: join("curb"), asphalt: join("asphalt"), paint: join("paint"), rings, island: islands.length ? mergeGeometries(islands) : null, labels: parts.map((p) => p.label) };
  }, [roads, h, pavement]);

  return (
    <group>
      {m.walk && <mesh geometry={m.walk} receiveShadow><meshStandardMaterial map={pavement} roughness={0.95} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-1} /></mesh>}
      {m.rings.map((r, i) => <mesh key={i} geometry={r.geometry} receiveShadow><meshStandardMaterial map={r.map} roughness={0.95} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-1.5} polygonOffsetUnits={-1.5} /></mesh>)}
      {m.curb && <mesh geometry={m.curb} receiveShadow><meshStandardMaterial color={CURB} roughness={0.9} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} /></mesh>}
      {m.asphalt && <mesh geometry={m.asphalt} receiveShadow><meshStandardMaterial color={ASPHALT} roughness={0.92} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-3} polygonOffsetUnits={-3} /></mesh>}
      {m.paint && <mesh geometry={m.paint}><meshStandardMaterial color={PAINT} roughness={0.7} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} /></mesh>}
      {m.island && <mesh geometry={m.island} receiveShadow><meshStandardMaterial color="#6f9a55" roughness={1} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-5} polygonOffsetUnits={-5} /></mesh>}
      {showLabels && roads.map((r, i) => (
        <Html key={r.id} position={m.labels[i]} center zIndexRange={[2, 0]} style={{ pointerEvents: "none" }}>
          <div className="streetname">{r.name}</div>
        </Html>
      ))}
      {amenities.map((a) => <Park key={a.id} amenity={a} h={h} />)}
    </group>
  );
}

/** Street trees on both verges, every ~11 m, skipping spots that fall on another road or turning circle. */
export function streetTreeSpots(roads: Road[]) {
  const lines = roads.map((r) => ({ r, line: smoothLine(r.points, 1) }));
  const blocked = (x: number, z: number, own: Road) =>
    lines.some(({ r, line }) => {
      if (r === own) return false;
      const end = line[line.length - 1];
      if (r.endRadiusM && Math.hypot(x - end[0], z - end[1]) < r.endRadiusM + 4) return true;
      return line.some((p) => Math.hypot(x - p[0], z - p[1]) < r.widthM / 2 + 4);
    });
  const out: P[] = [];
  for (const { r, line } of lines) {
    const ns = normals(line), off = r.widthM / 2 + 1.7;
    for (let i = 6; i < line.length - 6; i += 11) {
      for (const s of [1, -1]) {
        const x = line[i][0] + ns[i][0] * off * s, z = line[i][1] + ns[i][1] * off * s;
        const end = line[line.length - 1];
        if (r.endRadiusM && Math.hypot(x - end[0], z - end[1]) < r.endRadiusM + 4) continue; // not on the turning circle
        if (!blocked(x, z, r)) out.push([x, z]);
      }
    }
  }
  return out;
}

export interface LampSpot { x: number; z: number; rot: number }

/** Street lamps on alternating verges every ~26 m, arm reaching over the road. Skips junctions, turning circles and street trees. */
export function streetLampSpots(roads: Road[], trees: P[]): LampSpot[] {
  const lines = roads.map((r) => ({ r, line: smoothLine(r.points, 1) }));
  const blocked = (x: number, z: number, own: Road) =>
    lines.some(({ r, line }) => {
      if (r === own) return false;
      const end = line[line.length - 1];
      if (r.endRadiusM && Math.hypot(x - end[0], z - end[1]) < r.endRadiusM + 4) return true;
      return line.some((p) => Math.hypot(x - p[0], z - p[1]) < r.widthM / 2 + 4);
    });
  const out: LampSpot[] = [];
  for (const { r, line } of lines) {
    const ns = normals(line), off = r.widthM / 2 + 1.2, end = line[line.length - 1];
    let side = 1;
    for (let i = 10; i < line.length - 8; i += 26) {
      side = -side;
      const x = line[i][0] + ns[i][0] * off * side, z = line[i][1] + ns[i][1] * off * side;
      if (r.endRadiusM && Math.hypot(x - end[0], z - end[1]) < r.endRadiusM + 4) continue;
      if (blocked(x, z, r) || trees.some((t) => Math.hypot(t[0] - x, t[1] - z) < 2.5)) continue;
      // arm points back over the road, along -normal*side
      out.push({ x, z, rot: Math.atan2(ns[i][1] * side, -ns[i][0] * side) });
    }
  }
  return out;
}
