import { useEffect, useMemo } from "react";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import type { Amenity } from "../api";
import { lineOf, normals, type P, type SceneRoad as Road } from "./geo";
import { pondOf } from "./ground";
import { useStore } from "../store";
import { ATM } from "./atmos";
import { SKY_GLSL } from "./Daylight";

type H = (x: number, z: number) => number;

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
  uniform float uNight;
  varying vec3 vWorld;
  #include <fog_pars_fragment>
  ${SKY_GLSL}
  void main() {
    // still water with a light breeze: the normal is tilted by two layers of drifting noise
    vec2 p = vWorld.xz + atmMood.w * vec2(0.12, 0.05);
    float e = 0.15;
    float n0 = atmN(p * 0.9) + 0.5 * atmN(p * 2.7 + 7.0);
    float nx = atmN((p + vec2(e, 0.0)) * 0.9) + 0.5 * atmN((p + vec2(e, 0.0)) * 2.7 + 7.0);
    float nz = atmN((p + vec2(0.0, e)) * 0.9) + 0.5 * atmN((p + vec2(0.0, e)) * 2.7 + 7.0);
    vec3 n = normalize(vec3(-(nx - n0) / e * 0.07, 1.0, -(nz - n0) / e * 0.07));
    vec3 v = normalize(vWorld - cameraPosition);
    vec3 r = reflect(v, n); r.y = abs(r.y);
    float fres = 0.04 + 0.8 * pow(1.0 - max(dot(-v, n), 0.0), 4.0);
    vec3 deep = mix(vec3(0.030, 0.085, 0.080), vec3(0.005, 0.012, 0.022), uNight);
    vec3 col = mix(deep, skyWithClouds(r), clamp(fres, 0.0, 1.0));
    col += atmSunColor * pow(max(dot(r, atmSunDir), 0.0), 420.0) * smoothstep(-0.05, 0.05, atmSunDir.y) * 8.0;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** A pond that mirrors the sky (blue by day, gold at sunset, ink at night), with a natural, irregular shore. */
function Pond({ cx, cz, r, h }: { cx: number; cz: number; r: number; h: H }) {
  const { water, bank } = useMemo(() => {
    const shore = (k: number) => {
      const s = new THREE.Shape();
      const n = 48;
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        // a lumpy, slightly elongated outline
        const rr = r * k * (1 + 0.14 * Math.sin(a * 2 + 0.7) + 0.08 * Math.sin(a * 3 + 2.1) + 0.05 * Math.sin(a * 5 + 0.3));
        const x = cx + Math.cos(a) * rr * 1.15, z = cz + Math.sin(a) * rr * 0.85;
        if (i) s.lineTo(x, -z); else s.moveTo(x, -z);
      }
      const g = new THREE.ShapeGeometry(s, 6);
      g.rotateX(-Math.PI / 2);
      return g;
    };
    const y = h(cx, cz);
    const water = shore(1); water.translate(0, y + 0.1, 0);
    const bank = shore(1.08); bank.translate(0, y + 0.08, 0);
    return { water, bank };
  }, [cx, cz, r, h]);
  const material = useMemo(() => new THREE.ShaderMaterial({ uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...ATM }, vertexShader: WATER_VERT, fragmentShader: WATER_FRAG, fog: true, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 }), []);
  useEffect(() => () => { water.dispose(); bank.dispose(); material.dispose(); }, [water, bank, material]);
  return (
    <group>
      <mesh geometry={bank} receiveShadow><meshStandardMaterial color="#a89a78" roughness={1} polygonOffset polygonOffsetFactor={-3} polygonOffsetUnits={-3} /></mesh>
      <mesh geometry={water} material={material} />
    </group>
  );
}

/** Street names, park names and ponds. The roads, footpaths and lawns themselves are part of the land (see city/Land.tsx). */
export function Streets({ roads, amenities, heightAt: h }: { roads: Road[]; amenities: Amenity[]; heightAt: H }) {
  const showLabels = useStore((s) => s.layers.labels);
  const names = useMemo(() => roads.map((r) => {
    const line = lineOf(r), [o0, o1] = r.own ?? [0, line.length - 1];
    const p = line[Math.floor(o0 + (o1 - o0) * (r.endRadiusM ? 0.55 : 0.12))];
    return { id: r.id, name: r.name, at: [p[0], h(p[0], p[1]) + 0.4, p[1]] as [number, number, number] };
  }), [roads, h]);
  const places = useMemo(() => amenities.map((a) => {
    const poly = a.polygon as P[], pond = pondOf(a, roads);
    const cx = poly.reduce((t, p) => t + p[0], 0) / poly.length, cz = poly.reduce((t, p) => t + p[1], 0) / poly.length;
    // the name sits beside the pond, not on it
    const x = pond ? pond.cx : cx, z = pond ? pond.cz + pond.r * 0.85 + 4 : cz;
    return { a, pond, at: [x, h(x, z) + 1.5, z] as [number, number, number] };
  }), [amenities, roads, h]);
  return (
    <group>
      {showLabels && names.map((n) => (
        <Html key={n.id} position={n.at} center zIndexRange={[2, 0]} style={{ pointerEvents: "none" }}>
          <div className="streetname">{n.name}</div>
        </Html>
      ))}
      {places.map(({ a, pond, at }) => (
        <group key={a.id}>
          {pond && <Pond cx={pond.cx} cz={pond.cz} r={pond.r} h={h} />}
          {showLabels && (
            <Html position={at} center zIndexRange={[2, 0]} style={{ pointerEvents: "none" }}>
              <div className="placename">{a.name}</div>
            </Html>
          )}
        </group>
      ))}
    </group>
  );
}

/** Street trees on both verges, every ~11 m, skipping spots that fall on another road or turning circle. */
export function streetTreeSpots(roads: Road[]) {
  const lines = roads.map((r) => ({ r, line: lineOf(r) }));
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
  const lines = roads.map((r) => ({ r, line: lineOf(r) }));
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
