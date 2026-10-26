import { useMemo } from "react";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import type { Amenity, Road } from "../api";
import { smoothLine, normals, type P } from "./geo";
import { useStore } from "../store";

/** Flat ribbon of half-width hw along a polyline, at height y. */
function ribbon(line: P[], ns: P[], hw: number, y: number, off = 0) {
  const pos: number[] = [], idx: number[] = [], uv: number[] = [];
  let dist = 0;
  line.forEach((p, i) => {
    const n = ns[i];
    if (i) dist += Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]);
    const cx = p[0] + n[0] * off, cz = p[1] + n[1] * off;
    pos.push(cx + n[0] * hw, y, cz + n[1] * hw, cx - n[0] * hw, y, cz - n[1] * hw);
    uv.push(0, dist / 2.4, 1, dist / 2.4);
    if (i) {
      const a = (i - 1) * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // ribbons are built from either winding; force normals up so lighting is consistent
  const nor = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < nor.count; i++) nor.setXYZ(i, 0, 1, 0);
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
  t.anisotropy = 8;
  return t;
}

const ASPHALT = "#55595c", CONCRETE = "#c3c1b8", CURB = "#e6e3da", PAINT = "#f1ecd2";

function Street({ road, pavement }: { road: Road; pavement: THREE.Texture }) {
  const showLabels = useStore((s) => s.layers.labels);
  // the turning-circle footpath is a ring, so its slabs are laid out on the ring's own planar UVs
  const ringPavement = useMemo(() => {
    const t = pavement.clone();
    const n = Math.max(2, ((road.endRadiusM ?? 0) * 2 + 6) / 2.4);
    t.repeat.set(n, n);
    t.needsUpdate = true;
    return t;
  }, [pavement, road.endRadiusM]);
  const parts = useMemo(() => {
    const line = smoothLine(road.points, 1);
    const ns = normals(line);
    const hw = road.widthM / 2;
    const end = line[line.length - 1];
    // dashed centre line on roads wide enough for two lanes: 3 m dash, 4 m gap
    const dashes: { x: number; z: number; rot: number }[] = [];
    if (road.widthM >= 6) {
      for (let i = 4; i < line.length - 4; i += 7) {
        const a = line[i], b = line[i + 1];
        if (road.endRadiusM && Math.hypot(a[0] - end[0], a[1] - end[1]) < road.endRadiusM + 2) continue;
        dashes.push({ x: a[0], z: a[1], rot: Math.atan2(b[0] - a[0], b[1] - a[1]) });
      }
    }
    return {
      walk: ribbon(line, ns, hw + 3, 0.12),
      curb: ribbon(line, ns, hw + 0.25, 0.18),
      asphalt: ribbon(line, ns, hw, 0.24),
      walkEnd: road.endRadiusM ? ringGeom(end, road.endRadiusM - 0.5, road.endRadiusM + 3, 0.14) : null,
      curbEnd: road.endRadiusM ? disc(end, road.endRadiusM + 0.25, 0.2) : null,
      asphaltEnd: road.endRadiusM ? disc(end, road.endRadiusM, 0.26) : null,
      island: road.endRadiusM ? disc(end, road.endRadiusM * 0.32, 0.32) : null,
      dashes,
      edgeL: ribbon(line, ns, 0.07, 0.27, hw - 0.5),
      edgeR: ribbon(line, ns, 0.07, 0.27, -(hw - 0.5)),
      edgeEnd: road.endRadiusM ? ringGeom(end, road.endRadiusM - 0.57, road.endRadiusM - 0.43, 0.27) : null,
      label: line[Math.floor(line.length * (road.endRadiusM ? 0.55 : 0.12))],
    };
  }, [road]);

  return (
    <group>
      <mesh geometry={parts.walk} receiveShadow><meshStandardMaterial map={pavement} roughness={0.95} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-1} /></mesh>
      <mesh geometry={parts.curb} receiveShadow><meshStandardMaterial color={CURB} roughness={0.9} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} /></mesh>
      <mesh geometry={parts.asphalt} receiveShadow><meshStandardMaterial color={ASPHALT} roughness={0.92} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-3} polygonOffsetUnits={-3} /></mesh>
      {parts.walkEnd && <mesh geometry={parts.walkEnd} receiveShadow><meshStandardMaterial map={ringPavement} roughness={0.95} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-1.5} polygonOffsetUnits={-1.5} /></mesh>}
      {parts.curbEnd && <mesh geometry={parts.curbEnd} receiveShadow><meshStandardMaterial color={CURB} roughness={0.9} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-2.5} polygonOffsetUnits={-2.5} /></mesh>}
      {parts.asphaltEnd && <mesh geometry={parts.asphaltEnd} receiveShadow><meshStandardMaterial color={ASPHALT} roughness={0.92} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-3.5} polygonOffsetUnits={-3.5} /></mesh>}
      {parts.island && <mesh geometry={parts.island} receiveShadow><meshStandardMaterial color="#6f9a55" roughness={1} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-5} polygonOffsetUnits={-5} /></mesh>}
      <mesh geometry={parts.edgeL}><meshStandardMaterial color={PAINT} roughness={0.7} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} /></mesh>
      <mesh geometry={parts.edgeR}><meshStandardMaterial color={PAINT} roughness={0.7} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} /></mesh>
      {parts.edgeEnd && <mesh geometry={parts.edgeEnd}><meshStandardMaterial color={PAINT} roughness={0.7} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-5} polygonOffsetUnits={-5} /></mesh>}
      {parts.dashes.map((d, i) => (
        <mesh key={i} position={[d.x, 0.27, d.z]} rotation-y={d.rot}>
          <boxGeometry args={[0.18, 0.02, 3]} />
          <meshStandardMaterial color={PAINT} roughness={0.7} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} />
        </mesh>
      ))}
      {showLabels && (
        <Html position={[parts.label[0], 0.4, parts.label[1]]} center zIndexRange={[2, 0]} style={{ pointerEvents: "none" }}>
          <div className="streetname">{road.name}</div>
        </Html>
      )}
    </group>
  );
}

function Park({ amenity }: { amenity: Amenity }) {
  const showLabels = useStore((s) => s.layers.labels);
  const { lawn, path, label } = useMemo(() => {
    const shape = new THREE.Shape();
    amenity.polygon.forEach(([x, z], i) => (i ? shape.lineTo(x, -z) : shape.moveTo(x, -z)));
    const lawn = new THREE.ShapeGeometry(shape);
    lawn.rotateX(-Math.PI / 2);
    lawn.translate(0, 0.1, 0);
    // a looping gravel path inset from the edge
    const cx = amenity.polygon.reduce((t, p) => t + p[0], 0) / amenity.polygon.length;
    const cz = amenity.polygon.reduce((t, p) => t + p[1], 0) / amenity.polygon.length;
    const ring = amenity.polygon.map(([x, z]) => [cx + (x - cx) * 0.72, cz + (z - cz) * 0.62] as P);
    const loop = smoothLine([...ring, ring[0]], 1);
    const path = ribbon(loop, normals(loop), 1.1, 0.16);
    return { lawn, path, label: [cx, cz] as P };
  }, [amenity]);
  return (
    <group>
      <mesh geometry={lawn} receiveShadow><meshStandardMaterial color="#8db866" roughness={1} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-1} /></mesh>
      <mesh geometry={path} receiveShadow><meshStandardMaterial color="#d8cdb2" roughness={1} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} /></mesh>
      {showLabels && (
        <Html position={[label[0], 1, label[1]]} center zIndexRange={[2, 0]} style={{ pointerEvents: "none" }}>
          <div className="placename">{amenity.name}</div>
        </Html>
      )}
    </group>
  );
}

export function Streets({ roads, amenities }: { roads: Road[]; amenities: Amenity[] }) {
  const pavement = useMemo(makePavementTexture, []);
  return (
    <group>
      {roads.map((r) => <Street key={r.id} road={r} pavement={pavement} />)}
      {amenities.map((a) => <Park key={a.id} amenity={a} />)}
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
