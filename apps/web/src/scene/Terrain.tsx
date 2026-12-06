import { Suspense, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Block } from "../api";
import { useStore } from "../store";
import { LOW_POWER } from "./quality";
import type { BuiltMask, P } from "./geo";
import { Forest, NeighbourHouses, type HouseSpot, type TreeKind, type TreeSpot } from "./Forest";

export interface SiteBounds { minX: number; maxX: number; minZ: number; maxZ: number }

// ---------- deterministic noise ----------
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const hash = (x: number, z: number) => {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
function vnoise(x: number, z: number) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash(xi, zi), b = hash(xi + 1, zi), c = hash(xi, zi + 1), d = hash(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x: number, z: number, oct = 5) {
  let amp = 0.5, f = 1, sum = 0, norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise(x * f + i * 17.3, z * f - i * 9.1);
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}

const MARGIN = 170; // terrain extends this far beyond the lots
const FLAT = 18; // flat build pad around the lots
const RELIEF = 34; // maximum hill height in meters

export function makeTerrain(b: SiteBounds) {
  const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
  const half = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) / 2 + MARGIN;
  const rect = { x0: b.minX - FLAT, x1: b.maxX + FLAT, z0: b.minZ - FLAT, z1: b.maxZ + FLAT };
  const heightAt = (x: number, z: number) => {
    const dx = Math.max(rect.x0 - x, 0, x - rect.x1), dz = Math.max(rect.z0 - z, 0, z - rect.z1);
    const d = Math.hypot(dx, dz);
    // graded embankment from the pad up into the natural ground
    const bump = smooth(2, 95, d);
    const base = fbm(x * 0.008 + 3.1, z * 0.008 - 7.7, 5); // broad hills
    const ridge = 1 - Math.abs(fbm(x * 0.013 - 11, z * 0.013 + 5, 4) * 2 - 1); // ridges
    const detail = fbm(x * 0.05, z * 0.05, 3) * 0.06;
    const shape = Math.pow(base, 1.7) * 0.75 + Math.pow(ridge, 3) * 0.35 + detail;
    return bump * RELIEF * shape;
  };
  return { cx, cz, half, rect, heightAt };
}
type T = ReturnType<typeof makeTerrain>;

const slopeAt = (t: T, x: number, z: number) => {
  const e = 1.5;
  return Math.hypot(t.heightAt(x + e, z) - t.heightAt(x - e, z), t.heightAt(x, z + e) - t.heightAt(x, z - e)) / (2 * e);
};

// ---------- ground detail texture: neutral grass/soil breakup, multiplied by vertex colors ----------
function makeDetailTexture() {
  const size = 512;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  g.fillStyle = "#c8c8c8";
  g.fillRect(0, 0, size, size);
  const r = rng(11);
  const wrap = (x: number, y: number, draw: (ox: number, oy: number) => void) => {
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) if (x + ox > -20 && x + ox < size + 20 && y + oy > -20 && y + oy < size + 20) draw(ox, oy);
  };
  for (let i = 0; i < 26000; i++) {
    const x = r() * size, y = r() * size, len = 3 + r() * 9, a = -Math.PI / 2 + (r() - 0.5) * 1.1;
    const v = 150 + Math.floor(r() * 105);
    g.strokeStyle = `rgba(${v},${v + Math.floor(r() * 12)},${v - Math.floor(r() * 18)},0.55)`;
    g.lineWidth = 0.7 + r() * 0.8;
    wrap(x, y, (ox, oy) => {
      g.beginPath();
      g.moveTo(x + ox, y + oy);
      g.lineTo(x + ox + Math.cos(a) * len, y + oy + Math.sin(a) * len);
      g.stroke();
    });
  }
  for (let i = 0; i < 1500; i++) {
    g.fillStyle = `rgba(90,80,60,${0.05 + r() * 0.08})`;
    const x = r() * size, y = r() * size, rad = 1 + r() * 4;
    wrap(x, y, (ox, oy) => { g.beginPath(); g.arc(x + ox, y + oy, rad, 0, 7); g.fill(); });
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function Terrain({ bounds, built, streetTrees, houseUrls = [] }: { bounds: SiteBounds; built: BuiltMask; streetTrees: P[]; houseUrls?: string[] }) {
  const t = useMemo(() => makeTerrain(bounds), [bounds]);
  const tex = useMemo(() => {
    const x = makeDetailTexture();
    x.repeat.set((t.half * 2) / 9, (t.half * 2) / 9);
    return x;
  }, [t]);

  const topGeometry = useMemo(() => {
    const N = 256;
    const g = new THREE.PlaneGeometry(t.half * 2, t.half * 2, N, N);
    g.rotateX(-Math.PI / 2);
    g.translate(t.cx, 0, t.cz);
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) pos.setY(i, t.heightAt(pos.getX(i), pos.getZ(i)) - 0.1);
    g.computeVertexNormals();
    const nor = g.attributes.normal as THREE.BufferAttribute;
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color(), rock = new THREE.Color("#8d8576"), dirt = new THREE.Color("#8a6f4e"), dry = new THREE.Color("#a4a65a");
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i), y = pos.getY(i);
      const n1 = fbm(x * 0.06, z * 0.06, 3), n2 = fbm(x * 0.012 + 40, z * 0.012, 3);
      const slope = 1 - nor.getY(i);
      const dx = Math.max(t.rect.x0 - x, 0, x - t.rect.x1), dz = Math.max(t.rect.z0 - z, 0, z - t.rect.z1);
      const lawn = 1 - smooth(0, 40, Math.hypot(dx, dz));
      // grass: fresh and saturated on the lawn, drier and yellower on high, open ground
      c.setRGB(0.27 + 0.13 * n1 + 0.04 * lawn, 0.46 + 0.14 * n1 + 0.04 * lawn, 0.17 + 0.05 * n1);
      c.lerp(dry, smooth(0.35, 0.85, n2) * 0.35 * (1 - lawn));
      c.lerp(dirt, smooth(0.28, 0.5, slope + (n1 - 0.5) * 0.12) * 0.7);
      c.lerp(rock, smooth(0.38, 0.62, slope + (n1 - 0.5) * 0.1) * 0.9);
      if (y > RELIEF * 0.72) c.lerp(rock, smooth(RELIEF * 0.72, RELIEF * 0.95, y) * 0.35);
      col.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    return g;
  }, [t]);

  // cut-away walls on all four sides that follow the terrain profile, in three strata
  const skirt = useMemo(() => {
    const N = 128, floor = -16;
    const pos: number[] = [], col: number[] = [];
    const strata: [number, number, string][] = [[0, 1.6, "#5a4630"], [1.6, 9, "#a08566"], [9, 99, "#6c7076"]];
    const edge = (i: number, side: number): [number, number] => {
      const u = -t.half + (2 * t.half * i) / N;
      if (side === 0) return [t.cx + u, t.cz + t.half];
      if (side === 1) return [t.cx + t.half, t.cz - u];
      if (side === 2) return [t.cx - u, t.cz - t.half];
      return [t.cx - t.half, t.cz + u];
    };
    for (let side = 0; side < 4; side++) {
      for (let i = 0; i < N; i++) {
        const [xa, za] = edge(i, side), [xb, zb] = edge(i + 1, side);
        const ha = t.heightAt(xa, za) - 0.1, hb = t.heightAt(xb, zb) - 0.1;
        for (const [d0, d1, hex] of strata) {
          const c = new THREE.Color(hex);
          // slight per-column tint so the strata do not look like flat stripes
          c.offsetHSL(0, 0, (hash(i, side + d0) - 0.5) * 0.04);
          const ya0 = Math.max(ha - d0, floor), ya1 = Math.max(ha - d1, floor), yb0 = Math.max(hb - d0, floor), yb1 = Math.max(hb - d1, floor);
          if (ya0 - ya1 < 0.001 && yb0 - yb1 < 0.001) continue;
          pos.push(xa, ya0, za, xb, yb0, zb, xb, yb1, zb, xa, ya0, za, xb, yb1, zb, xa, ya1, za);
          for (let k = 0; k < 6; k++) col.push(c.r, c.g, c.b);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  }, [t]);

  return (
    <group>
      <mesh geometry={topGeometry} receiveShadow>
        <meshStandardMaterial vertexColors map={tex} roughness={1} />
      </mesh>
      <mesh geometry={skirt}>
        <meshStandardMaterial vertexColors roughness={1} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[t.cx, -16, t.cz]} rotation-x={Math.PI / 2}>
        <planeGeometry args={[t.half * 2, t.half * 2]} />
        <meshStandardMaterial color="#4b4d52" roughness={1} />
      </mesh>
      <Grass t={t} built={built} />
      <Vegetation t={t} built={built} streetTrees={streetTrees} houseUrls={houseUrls} />
    </group>
  );
}

function blockBoxes(blocks: Block[], margin: number) {
  return blocks
    .filter((b) => b.lots.length)
    .map((b) => {
      const pts = b.lots.flatMap((l) => l.polygon);
      const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
      return { x0: Math.min(...xs) - margin, x1: Math.max(...xs) + margin, z0: Math.min(...zs) - margin, z1: Math.max(...zs) + margin };
    });
}
const inBoxes = (boxes: ReturnType<typeof blockBoxes>, x: number, z: number) => boxes.some((b) => x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1);

/** Instanced grass tufts with a gentle wind sway, dense near the site and thinning out with distance. */
function Grass({ t, built }: { t: T; built: BuiltMask }) {
  const mesh = useRef<THREE.InstancedMesh>(null!);
  const uTime = useRef({ value: 0 });

  const geometry = useMemo(() => {
    // one tuft = 5 tapered blades fanned around the centre
    const pos: number[] = [], col: number[] = [];
    const r = rng(3);
    for (let b = 0; b < 5; b++) {
      const a = (b / 5) * Math.PI * 2 + r(), off = r() * 0.12, h = 0.45 + r() * 0.5, w = 0.07 + r() * 0.04, lean = 0.12 + r() * 0.22;
      const cx = Math.cos(a) * off, cz = Math.sin(a) * off, dx = -Math.sin(a), dz = Math.cos(a);
      pos.push(cx - dx * w, 0, cz - dz * w, cx + dx * w, 0, cz + dz * w, cx + Math.cos(a) * lean, h, cz + Math.sin(a) * lean);
      col.push(0.55, 0.62, 0.45, 0.55, 0.62, 0.45, 1.25, 1.3, 0.85); // dark base, bright tip
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  }, []);

  const material = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide });
    m.onBeforeCompile = (s) => {
      s.uniforms.uTime = uTime.current;
      s.vertexShader = "uniform float uTime;\n" + s.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
         float ph = uTime * 1.5 + (instanceMatrix[3].x + instanceMatrix[3].z) * 0.28;
         float sway = (sin(ph) * 0.6 + sin(ph * 2.3 + 1.7) * 0.25) * 0.14 * position.y;
         transformed.x += sway; transformed.z += sway * 0.6;`,
      );
    };
    return m;
  }, []);

  const items = useMemo(() => {
    const r = rng(21);
    const out: { x: number; y: number; z: number; s: number; rot: number; tone: number }[] = [];
    const COUNT = LOW_POWER ? 12000 : 26000, reach = 130;
    let guard = 0;
    while (out.length < COUNT && guard++ < COUNT * 12) {
      const x = t.rect.x0 - reach + r() * (t.rect.x1 - t.rect.x0 + reach * 2);
      const z = t.rect.z0 - reach + r() * (t.rect.z1 - t.rect.z0 + reach * 2);
      if (Math.abs(x - t.cx) > t.half - 2 || Math.abs(z - t.cz) > t.half - 2 || built(x, z)) continue;
      // keep the neighbouring streets (see Vegetation) clear
      if (x > t.rect.x0 - 14 && x < t.rect.x1 + 14 && (Math.abs(z - (t.rect.z0 - 36)) < 4.2 || Math.abs(z - (t.rect.z1 + 36)) < 4.2)) continue;
      const dx = Math.max(t.rect.x0 - x, 0, x - t.rect.x1), dz = Math.max(t.rect.z0 - z, 0, z - t.rect.z1);
      const d = Math.hypot(dx, dz);
      if (r() > 1 - d / reach) continue; // thin out with distance
      if (slopeAt(t, x, z) > 0.55) continue; // no grass on steep rock
      out.push({ x, y: t.heightAt(x, z) - 0.12, z, s: 0.8 + r() * 1.1, rot: r() * 6.283, tone: r() });
    }
    return out;
  }, [t, built]);

  useLayoutEffect(() => {
    const o = new THREE.Object3D();
    const c = new THREE.Color();
    items.forEach((it, i) => {
      o.position.set(it.x, it.y, it.z);
      o.rotation.set(0, it.rot, 0);
      o.scale.set(it.s, it.s * (0.8 + it.tone * 0.5), it.s);
      o.updateMatrix();
      mesh.current.setMatrixAt(i, o.matrix);
      c.setHSL(0.24 + it.tone * 0.07, 0.5, 0.26 + it.tone * 0.12);
      mesh.current.setColorAt(i, c);
    });
    mesh.current.instanceMatrix.needsUpdate = true;
    if (mesh.current.instanceColor) mesh.current.instanceColor.needsUpdate = true;
  }, [items]);

  useFrame((_, dt) => {
    uTime.current.value += dt;
  });

  const visible = useStore((s) => s.layers.grass);
  return <instancedMesh key={items.length} ref={mesh} args={[geometry, material, items.length]} frustumCulled={false} visible={visible} />;
}

/** Concrete plinths and asphalt roads around each block, with dashed centre lines in the gaps between blocks. */
export function SiteRoads({ blocks }: { blocks: Block[] }) {
  const boxes = useMemo(() => blockBoxes(blocks, 0).sort((a, b) => a.z0 - b.z0), [blocks]);
  const dashes = useMemo(() => {
    const out: [number, number][] = [];
    for (let i = 0; i < boxes.length - 1; i++) {
      const gap = boxes[i + 1].z0 - boxes[i].z1;
      if (gap < 6) continue;
      const z = (boxes[i].z1 + boxes[i + 1].z0) / 2;
      const x0 = Math.min(boxes[i].x0, boxes[i + 1].x0) - 6, x1 = Math.max(boxes[i].x1, boxes[i + 1].x1) + 6;
      for (let x = x0; x < x1; x += 6) out.push([x, z]);
    }
    return out;
  }, [boxes]);

  return (
    <group>
      {boxes.map((b, i) => (
        <group key={i}>
          <mesh position={[(b.x0 + b.x1) / 2, 0.01, (b.z0 + b.z1) / 2]} receiveShadow>
            <boxGeometry args={[b.x1 - b.x0 + 12, 0.1, b.z1 - b.z0 + 12]} />
            <meshStandardMaterial color="#4a4e54" roughness={0.95} />
          </mesh>
          <mesh position={[(b.x0 + b.x1) / 2, 0.06, (b.z0 + b.z1) / 2]} receiveShadow>
            <boxGeometry args={[b.x1 - b.x0 + 3, 0.1, b.z1 - b.z0 + 3]} />
            <meshStandardMaterial color="#aeb0aa" roughness={0.9} />
          </mesh>
        </group>
      ))}
      {dashes.map(([x, z], i) => (
        <mesh key={i} position={[x, 0.07, z]}>
          <boxGeometry args={[3, 0.05, 0.25]} />
          <meshStandardMaterial color="#e8e3c8" roughness={0.8} />
        </mesh>
      ))}
    </group>
  );
}

function Vegetation({ t, built, streetTrees, houseUrls }: { t: T; built: BuiltMask; streetTrees: P[]; houseUrls: string[] }) {
  const showTrees = useStore((s) => s.layers.trees);
  const showContext = useStore((s) => s.layers.context);

  // existing neighbourhood streets beyond the site, one north and one south, draped on the terrain
  const neighbours = useMemo(() => {
    const x0 = t.rect.x0 - 10, x1 = t.rect.x1 + 10;
    return [t.rect.z0 - 36, t.rect.z1 + 36].filter((z) => Math.abs(z - t.cz) < t.half - 30).map((z) => ({ z, x0, x1 }));
  }, [t]);
  const nearNeighbourStreet = (x: number, z: number, m: number) => neighbours.some((s) => x > s.x0 - 4 && x < s.x1 + 4 && Math.abs(z - s.z) < m);

  const streetGeom = useMemo(() => {
    const pos: number[] = [], idx: number[] = [];
    for (const s of neighbours) {
      const base = pos.length / 3;
      for (let x = s.x0, i = 0; x <= s.x1; x += 2, i++) {
        for (const dz of [-3.5, 3.5]) pos.push(x, t.heightAt(x, s.z + dz) + 0.1, s.z + dz);
        if (i) { const a = base + (i - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }, [neighbours, t]);

  // footpaths on both sides of the neighbouring streets, and dashed centre lines
  const { walkGeom, dashes } = useMemo(() => {
    const pos: number[] = [], idx: number[] = [], dashes: { x: number; y: number; z: number }[] = [];
    for (const s of neighbours) {
      for (const side of [-1, 1]) {
        const base = pos.length / 3;
        for (let x = s.x0, i = 0; x <= s.x1; x += 2, i++) {
          for (const dz of [3.5, 5.7]) { const z = s.z + side * dz; pos.push(x, t.heightAt(x, z) + 0.12, z); }
          if (i) { const a = base + (i - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
        }
      }
      for (let x = s.x0 + 3; x < s.x1 - 3; x += 7) dashes.push({ x, y: t.heightAt(x, s.z) + 0.1, z: s.z });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return { walkGeom: g, dashes };
  }, [neighbours, t]);

  const { trees, buildings, houses } = useMemo(() => {
    const r = rng(7);
    const trees: TreeSpot[] = [];
    const buildings: { x: number; y: number; z: number; w: number; h: number; d: number }[] = [];
    const houses: HouseSpot[] = [];
    const tree = (x: number, z: number, kind: TreeKind, s: number) => trees.push({ x, y: t.heightAt(x, z) - 0.15, z, s, rot: r() * Math.PI * 2, tint: r(), kind });
    // woodland: broadleaf on the hills, thinning into scattered palms on the low ground, shrubs at the edges
    for (let i = 0; i < 5000 && trees.length < 1000; i++) {
      const x = t.cx + (r() * 2 - 1) * (t.half - 6), z = t.cz + (r() * 2 - 1) * (t.half - 6);
      if (built(x, z) || built(x + 3, z) || built(x - 3, z) || built(x, z + 3) || built(x, z - 3)) continue;
      if (nearNeighbourStreet(x, z, 22)) continue;
      const dx = Math.max(t.rect.x0 - x, 0, x - t.rect.x1), dz = Math.max(t.rect.z0 - z, 0, z - t.rect.z1);
      if (Math.hypot(dx, dz) < 4) continue;
      const h = t.heightAt(x, z);
      if (slopeAt(t, x, z) > 0.7) continue;
      const forest = fbm(x * 0.02 + 9, z * 0.02 - 4, 3);
      if (r() > 0.14 + forest * 0.75) continue;
      const low = h < 5;
      const kind: TreeKind = forest < 0.45 && r() < 0.35 ? "shrub" : low && r() < 0.3 ? "palm" : "broad";
      tree(x, z, kind, kind === "shrub" ? 0.8 + r() * 0.9 : kind === "palm" ? 0.85 + r() * 0.3 : 0.75 + r() * 0.65);
    }
    // coconut palms along the subdivision's streets
    for (const [x, z] of streetTrees) tree(x, z, "palm", 0.8 + r() * 0.2);
    // houses lining both sides of each neighbouring street, set back 6 m, on a 15 m plot rhythm, facing the street
    for (const s of neighbours) {
      for (const side of [-1, 1]) {
        for (let x = s.x0 + 8; x < s.x1 - 8; x += 15) {
          if (r() < 0.12) continue; // the odd vacant plot
          const w = 13, d = 13;
          const z = s.z + side * (3.5 + 6 + d / 2);
          const ys = [t.heightAt(x - w / 2, z - d / 2), t.heightAt(x + w / 2, z - d / 2), t.heightAt(x - w / 2, z + d / 2), t.heightAt(x + w / 2, z + d / 2)];
          if (Math.max(...ys) - Math.min(...ys) > 2.2 || built(x, z)) continue;
          const y = Math.min(...ys) - 0.15;
          houses.push({ x: x + (r() - 0.5) * 1.5, y, z, rot: side === -1 ? 0 : Math.PI, model: Math.floor(r() * 3) });
          buildings.push({ x, y, z, w: 9, h: 5, d: 10 });
          // front-garden shrubs and the occasional yard tree
          for (const sx of [-4.5, 4.5]) tree(x + sx, z - side * (d / 2 - 1), "shrub", 0.7 + r() * 0.4);
          if (r() < 0.5) tree(x + (r() - 0.5) * 8, z + side * (d / 2 + 2), r() < 0.5 ? "palm" : "broad", 0.7 + r() * 0.3);
        }
      }
    }
    return { trees, buildings, houses };
  }, [t, built, streetTrees, neighbours]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <Forest spots={trees} visible={showTrees} />
      {houseUrls.length ? (
        <Suspense fallback={<Massing buildings={buildings} visible={showContext} />}>
          <NeighbourHouses urls={houseUrls} spots={houses} visible={showContext} />
        </Suspense>
      ) : (
        <Massing buildings={buildings} visible={showContext} />
      )}
      <mesh geometry={streetGeom} receiveShadow visible={showContext}>
        <meshStandardMaterial color="#55595c" roughness={0.95} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
      </mesh>
      <mesh geometry={walkGeom} receiveShadow visible={showContext}>
        <meshStandardMaterial color="#cdcbc1" roughness={0.95} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-3} polygonOffsetUnits={-3} />
      </mesh>
      {dashes.map((d, i) => (
        <mesh key={i} position={[d.x, d.y, d.z]} visible={showContext}>
          <boxGeometry args={[3, 0.02, 0.16]} />
          <meshStandardMaterial color="#f1ecd2" roughness={0.7} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} />
        </mesh>
      ))}
    </>
  );
}

/** Neighbouring buildings as white massing volumes with a dark outline, like an architect's site model. */
function Massing({ buildings, visible }: { buildings: { x: number; y: number; z: number; w: number; h: number; d: number }[]; visible: boolean }) {
  const { mesh, edges } = useMemo(() => {
    if (!buildings.length) return { mesh: null, edges: null };
    const parts = buildings.map((b) => {
      const g = new THREE.BoxGeometry(b.w, b.h, b.d);
      g.translate(b.x, b.y + b.h / 2, b.z);
      return g;
    });
    const mesh = mergeGeometries(parts);
    parts.forEach((p) => p.dispose());
    return { mesh, edges: new THREE.EdgesGeometry(mesh, 30) };
  }, [buildings]);
  if (!mesh || !edges) return null;
  return (
    <group visible={visible}>
      <mesh geometry={mesh} castShadow receiveShadow>
        <meshStandardMaterial color="#f4f4f1" roughness={0.9} />
      </mesh>
      <lineSegments geometry={edges}>
        <lineBasicMaterial color="#1b2220" transparent opacity={0.55} />
      </lineSegments>
    </group>
  );
}
