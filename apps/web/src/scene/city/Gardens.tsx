// The gardens of lots that already have a house: a driveway and a path out to the street, hedges on the boundary, a
// low front wall, planting and a parked car. And the entrance to the subdivision where its street meets the city.
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { withAtmosphere } from "../atmos";
import { rng } from "../ground";
import { lineOf, pointInPoly, type P, type SceneRoad } from "../geo";
import type { HousePlan } from "../HouseViews";
import { THICKNESS } from "../Lots";
import type { Parked, Tree } from "./plan";
import type { RoadField } from "./landmap";

interface Block { x: number; y: number; z: number; w: number; h: number; d: number; rot: number; tint: number }
export interface Gardens { hedges: Block[]; walls: Block[]; paving: { pos: number[]; col: number[] }; trees: Tree[]; cars: Parked[]; lamps: Block[] }

type H = (x: number, z: number) => number;

/** Works out every garden once, from where the houses stand. Nothing here depends on what is selected. */
export function planGardens(plans: HousePlan[], field: RoadField, landAt: H): Gardens {
  const out: Gardens = { hedges: [], walls: [], paving: { pos: [], col: [] }, trees: [], cars: [], lamps: [] };
  for (const { lot, asset, place } of plans) {
    const r = rng(lot.id * 7919 + 5), poly = lot.polygon as P[], top = lot.elevation + THICKNESS, s = place.scale;
    const fx = Math.sin(place.rot), fz = Math.cos(place.rot), rx = Math.cos(place.rot), rz = -Math.sin(place.rot);
    const world = (a: number, b: number): P => [place.x + rx * a + fx * b, place.z + rz * a + fz * b];
    const local = (x: number, z: number): P => [(x - place.x) * rx + (z - place.z) * rz, (x - place.x) * fx + (z - place.z) * fz];
    const W = (asset.size.x * s) / 2, D = (asset.size.z * s) / 2;
    const drive = asset.yard?.drive ? { x: asset.yard.drive.x * s, z: asset.yard.drive.z * s, w: asset.yard.drive.w * s } : { x: W - 1.7, z: D, w: 2.9 };
    const path = asset.yard?.path ? { x: asset.yard.path.x * s, z: asset.yard.path.z * s, w: asset.yard.path.w * s } : { x: -W * 0.3, z: D, w: 1.5 };
    /** Distance from the house front along +z to the lot's edge, and on to the kerb. */
    const reach = (x: number, z: number) => {
      let edge = 0; while (edge < 40 && pointInPoly(...world(x, z + edge + 0.25), poly)) edge += 0.25;
      let kerb = edge; while (kerb < edge + 9 && field.at(...world(x, z + kerb)) > 0.25) kerb += 0.25;
      return { edge, kerb: kerb >= edge + 9 ? edge : kerb };
    };
    // slabs, one metre at a time, following the ground once they leave the lot
    const pave = (q: { x: number; z: number; w: number }, tone: [number, number, number], flare: number) => {
      const { edge, kerb } = reach(q.x, q.z);
      const y = (x: number, z: number, b: number) => (b <= q.z + edge + 0.05 ? top + 0.035 : landAt(x, z) + 0.05);
      for (let a = 0; a < kerb; a += 1) {
        const b0 = q.z + a, b1 = q.z + Math.min(kerb, a + 1), w0 = (q.w / 2) * (1 + flare * Math.max(0, (a - edge) / 4)), w1 = (q.w / 2) * (1 + flare * Math.max(0, (Math.min(kerb, a + 1) - edge) / 4)), k = 0.92 + r() * 0.14;
        const c = [[q.x - w0, b0], [q.x + w0, b0], [q.x + w1, b1 - 0.04], [q.x - w1, b1 - 0.04]].map(([i, j]) => { const [x, z] = world(i, j); return [x, y(x, z, j), z]; });
        for (const i of [0, 3, 1, 1, 3, 2]) { out.paving.pos.push(...c[i]); out.paving.col.push(tone[0] * k, tone[1] * k, tone[2] * k); }
      }
      return edge;
    };
    const room = pave(drive, [0.44, 0.42, 0.385], 0.35);
    pave(path, [0.50, 0.44, 0.36], 0);
    if (room > 4.9 && r() < 0.8) { const [x, z] = world(drive.x, drive.z + 2.6); out.cars.push({ x, y: top + 0.04, z, rot: place.rot + (r() < 0.6 ? Math.PI : 0), kind: r() < 0.5 ? 0 : 1, color: Math.floor(r() * 8) }); }

    // boundary: hedges on the sides and the back, a low wall with openings along the front
    const n = poly.length, mid = poly.reduce((a, p) => [a[0] + p[0] / n, a[1] + p[1] / n], [0, 0]);
    const facing = poly.map((a, i) => { const b = poly[(i + 1) % n]; return local((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)[1] - local(mid[0], mid[1])[1]; });
    const front = facing.indexOf(Math.max(...facing));
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]), tx = (b[0] - a[0]) / L, tz = (b[1] - a[1]) / L;
      let nx = -tz, nz = tx;
      if ((mid[0] - a[0]) * nx + (mid[1] - a[1]) * nz < 0) { nx = -nx; nz = -nz; }
      const rot = Math.atan2(-tz, tx), inset = 0.95, len = i === front ? 0.8 : 1.45;
      for (let d = inset + len / 2; d < L - inset; d += len) {
        const x = a[0] + tx * d + nx * inset, z = a[1] + tz * d + nz * inset, [lx] = local(x, z);
        if (i === front) {
          if (Math.abs(lx - drive.x) < drive.w / 2 + 0.55 || Math.abs(lx - path.x) < path.w / 2 + 0.5) continue;
          out.walls.push({ x, y: top, z, w: len + 0.01, h: 0.5, d: 0.2, rot, tint: 0.9 });
          if (r() < 0.55) out.trees.push({ x: x + nx * 0.7, y: top - 0.1, z: z + nz * 0.7, s: 0.4 + r() * 0.3, kind: "shrub", tint: r(), near: true });
        } else out.hedges.push({ x, y: top - 0.05, z, w: len + 0.02, h: 0.95 + r() * 0.16, d: 0.62 + r() * 0.12, rot, tint: r() });
      }
      if (i === front) for (const q of [drive.x - drive.w / 2 - 0.32, drive.x + drive.w / 2 + 0.32]) {
        // gate piers with a lamp on top
        const t = (() => { let best = 0, bd = 1e9; for (let d = 0; d < L; d += 0.1) { const e = Math.abs(local(a[0] + tx * d + nx * inset, a[1] + tz * d + nz * inset)[0] - q); if (e < bd) { bd = e; best = d; } } return best; })();
        const x = a[0] + tx * t + nx * inset, z = a[1] + tz * t + nz * inset;
        out.walls.push({ x, y: top, z, w: 0.42, h: 1.15, d: 0.42, rot, tint: 1 });
        out.lamps.push({ x, y: top + 1.15, z, w: 0.2, h: 0.24, d: 0.2, rot, tint: 1 });
      }
    });
    // planting: shrubs against the house, a tree in the back garden and a small one in front
    for (const [a, b] of [[-W - 0.6, D * 0.5], [W + 0.6, D * 0.3], [-W - 0.6, -D * 0.4], [W + 0.6, -D * 0.5], [-W * 0.5, -D - 0.7], [W * 0.5, -D - 0.7]] as P[]) {
      const [x, z] = world(a, b);
      if (r() < 0.8 && pointInPoly(x, z, poly)) out.trees.push({ x, y: top - 0.1, z, s: 0.55 + r() * 0.35, kind: "shrub", tint: r(), near: true });
    }
    const plant = (a: number, b: number, kind: Tree["kind"], size: number) => { const [x, z] = world(a, b); if (pointInPoly(x + 1.4, z, poly) && pointInPoly(x - 1.4, z, poly) && pointInPoly(x, z + 1.4, poly) && pointInPoly(x, z - 1.4, poly)) out.trees.push({ x, y: top - 0.1, z, s: size, kind, tint: r(), near: true }); };
    plant((r() < 0.5 ? -1 : 1) * (W * 0.6), -D - 2.6, r() < 0.3 ? "palm" : "broad", 0.42 + r() * 0.14);
    const free = Math.abs(drive.x) > Math.abs(path.x) ? -Math.sign(drive.x) : 1;
    plant(free * (W + 0.2), D + 2.2, r() < 0.4 ? "flame" : "broad", 0.3 + r() * 0.08);
  }
  return out;
}

/** The subdivision's entrance: a pair of low stone walls with the project's name, lamps and planting. */
export interface Entrance { x: number; y: number; z: number; rot: number; half: number }
export function planEntrances(roads: SceneRoad[], landAt: H): Entrance[] {
  const out: Entrance[] = [];
  for (const r of roads) {
    const line = lineOf(r), [a, b] = r.own ?? [0, line.length - 1];
    const put = (i: number, dir: 1 | -1) => {
      const p = line[i], q = line[i - dir * 4];
      if (!p || !q) return;
      out.push({ x: p[0], y: landAt(p[0], p[1]), z: p[1], rot: Math.atan2(p[0] - q[0], p[1] - q[1]), half: r.widthM / 2 });
    };
    if (a > 26) put(a - Math.min(a - 22, Math.round(a * 0.55)), -1);
    if (line.length - 1 - b > 26) put(b + Math.min(line.length - 1 - b - 22, Math.round((line.length - 1 - b) * 0.55)), 1);
  }
  return out;
}

const leafy = () => {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.95 });
  m.defines = { ...m.defines, LEAVES: 1, MATTE: 1 };
  m.onBeforeCompile = (s) => {
    withAtmosphere(s);
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vHedge; varying vec3 vHn;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvHedge = (instanceMatrix * vec4(position, 1.0)).xyz; vHn = normal;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vHedge; varying vec3 vHn;")
      .replace("#include <color_fragment>", `#include <color_fragment>
        vec2 hp = abs(vHn.y) > 0.5 ? vHedge.xz : vec2(vHedge.x + vHedge.z, vHedge.y);
        float hpx = fwidth(hp.x) + fwidth(hp.y);
        float leaf = mix(atmN(hp * 13.0) * 0.6 + atmN(hp * 29.0) * 0.4, 0.5, smoothstep(0.03, 0.14, hpx));
        diffuseColor.rgb *= mix(vec3(0.030, 0.062, 0.016), vec3(0.155, 0.235, 0.062), leaf) * (abs(vHn.y) > 0.5 ? 1.15 : 0.92);`);
  };
  return m;
};

function Boxes({ list, material, shadow = true }: { list: Block[]; material: THREE.Material; shadow?: boolean }) {
  const mesh = useMemo(() => {
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), material, Math.max(1, list.length)), o = new THREE.Object3D(), c = new THREE.Color();
    list.forEach((b, i) => { o.position.set(b.x, b.y, b.z); o.rotation.y = b.rot; o.scale.set(b.w, b.h, b.d); o.updateMatrix(); m.setMatrixAt(i, o.matrix); m.setColorAt(i, c.setScalar(0.85 + b.tint * 0.2)); });
    m.count = list.length; m.castShadow = shadow; m.receiveShadow = true; m.raycast = () => {};
    m.computeBoundingSphere();
    return m;
  }, [list, material, shadow]);
  useEffect(() => () => { mesh.geometry.dispose(); mesh.dispose(); }, [mesh]);
  return list.length ? <primitive object={mesh} /> : null;
}

/** The project's name in cut letters, drawn once on a canvas. */
function nameTexture(name: string) {
  const c = document.createElement("canvas");
  c.width = 1024; c.height = 128;
  const g = c.getContext("2d")!;
  g.textAlign = "center"; g.textBaseline = "middle";
  let px = 84;
  const font = () => { g.font = `600 ${px}px Geist, ui-sans-serif, system-ui, sans-serif`; };
  font();
  while (g.measureText(name.toUpperCase()).width > 960 && px > 20) { px -= 4; font(); }
  g.fillStyle = "rgba(0,0,0,0.35)"; g.fillText(name.toUpperCase(), 515, 70);
  g.fillStyle = "#fff"; g.fillText(name.toUpperCase(), 512, 66);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

export function GardenViews({ gardens, entrances, name, night, visible }: { gardens: Gardens; entrances: Entrance[]; name: string; night: number; visible: boolean }) {
  const kit = useMemo(() => ({
    hedge: leafy(),
    wall: new THREE.MeshStandardMaterial({ color: "#d9d3c6", roughness: 0.9 }),
    stone: new THREE.MeshStandardMaterial({ color: "#8f8577", roughness: 0.95 }),
    lamp: new THREE.MeshStandardMaterial({ color: "#f3ead6", emissive: "#ffc071", roughness: 0.5 }),
    paving: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide }),
    letters: new THREE.MeshStandardMaterial({ transparent: true, roughness: 0.5, emissive: "#ffd9a0", polygonOffset: true, polygonOffsetFactor: -2 }),
  }), []);
  const tex = useMemo(() => nameTexture(name), [name]);
  kit.letters.map = kit.letters.emissiveMap = tex;
  kit.lamp.emissiveIntensity = 0.03 + 3.2 * night;
  kit.letters.emissiveIntensity = 1.4 * night;
  useEffect(() => () => tex.dispose(), [tex]);
  useEffect(() => () => { for (const m of Object.values(kit)) m.dispose(); }, [kit]);
  const paving = useMemo(() => {
    const g = new THREE.BufferGeometry(), n = gardens.paving.pos.length;
    g.setAttribute("position", new THREE.Float32BufferAttribute(gardens.paving.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(Array.from({ length: n }, (_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(gardens.paving.col, 3));
    return g;
  }, [gardens]);
  useEffect(() => () => paving.dispose(), [paving]);
  const gate = useMemo(() => {
    const stone: Block[] = [], caps: Block[] = [], hedge: Block[] = [], lamps: Block[] = [], signs: { x: number; y: number; z: number; rot: number }[] = [];
    for (const e of entrances) for (const s of [1, -1]) {
      const at = (a: number, b: number) => ({ x: e.x + Math.cos(e.rot) * a + Math.sin(e.rot) * b, z: e.z - Math.sin(e.rot) * a + Math.cos(e.rot) * b });
      const near = e.half + 4.6, c = near + 3.4, y = e.y - 0.4;
      stone.push({ ...at(s * c, 0), y, w: 6.4, h: 2.15, d: 0.55, rot: e.rot, tint: 0.9 }, { ...at(s * near, 0), y, w: 0.95, h: 3.3, d: 0.95, rot: e.rot, tint: 0.6 });
      caps.push({ ...at(s * c, 0), y: y + 2.15, w: 6.6, h: 0.14, d: 0.75, rot: e.rot, tint: 1 }, { ...at(s * near, 0), y: y + 3.3, w: 1.15, h: 0.16, d: 1.15, rot: e.rot, tint: 1 });
      lamps.push({ ...at(s * near, 0), y: y + 3.46, w: 0.5, h: 0.55, d: 0.5, rot: e.rot, tint: 1 });
      for (const f of [1, -1]) hedge.push({ ...at(s * c, f * 0.75), y: y - 0.1, w: 6.2, h: 0.95, d: 0.7, rot: e.rot, tint: 0.7 });
      for (const f of [1, -1]) signs.push({ ...at(s * (c + 0.2), f * 0.285), y: y + 1.5, rot: e.rot + (f < 0 ? Math.PI : 0) });
    }
    return { stone, caps, hedge, lamps, signs };
  }, [entrances]);
  return (
    <group>
      <group visible={visible}>
        <mesh geometry={paving} material={kit.paving} receiveShadow onUpdate={(m) => (m.raycast = () => {})} />
        <Boxes list={gardens.hedges} material={kit.hedge} />
        <Boxes list={gardens.walls} material={kit.wall} />
        <Boxes list={gardens.lamps} material={kit.lamp} shadow={false} />
      </group>
      <Boxes list={gate.stone} material={kit.stone} />
      <Boxes list={gate.caps} material={kit.wall} />
      <Boxes list={gate.hedge} material={kit.hedge} />
      <Boxes list={gate.lamps} material={kit.lamp} shadow={false} />
      {gate.signs.map((g, i) => (
        <mesh key={i} position={[g.x, g.y, g.z]} rotation-y={g.rot} material={kit.letters} onUpdate={(m) => (m.raycast = () => {})}><planeGeometry args={[5.6, 0.7]} /></mesh>
      ))}
    </group>
  );
}
