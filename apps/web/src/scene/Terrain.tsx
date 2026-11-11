// The land the subdivision sits on, presented like an architect's site model: a rounded slab of ground on a
// paper-coloured table. The pad follows the lots' elevations and low hills rise toward the edge.
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { Block } from "../api";
import { useStore } from "../store";
import type { BuiltMask, P } from "./geo";
import { Forest, type TreeKind, type TreeSpot } from "./Forest";
import { BASE_Y, CORNER, fbm, rng, smooth, type Ground } from "./ground";

const slopeAt = (t: Ground, x: number, z: number) => {
  const e = 1.5;
  return Math.hypot(t.heightAt(x + e, z) - t.heightAt(x - e, z), t.heightAt(x, z + e) - t.heightAt(x, z - e)) / (2 * e);
};

/** Maps a point of the unit square onto the rounded outline of the land. */
function squircle(u: number, v: number): [number, number] {
  const m = Math.max(Math.abs(u), Math.abs(v));
  if (m < 1e-6) return [0, 0];
  const s = Math.pow(Math.pow(Math.abs(u / m), CORNER) + Math.pow(Math.abs(v / m), CORNER), -1 / CORNER);
  return [u * s, v * s];
}

// ground detail texture: neutral grass breakup, multiplied by vertex colours
function makeDetailTexture() {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  g.fillStyle = "#d2d2d2";
  g.fillRect(0, 0, size, size);
  const r = rng(11);
  for (let i = 0; i < 7000; i++) {
    const x = r() * size, y = r() * size, len = 2 + r() * 6, a = -Math.PI / 2 + (r() - 0.5) * 1.1;
    const v = 170 + Math.floor(r() * 85);
    g.strokeStyle = `rgba(${v},${v + Math.floor(r() * 10)},${v - Math.floor(r() * 16)},0.5)`;
    g.lineWidth = 0.6 + r() * 0.7;
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      if (x + ox < -10 || x + ox > size + 10 || y + oy < -10 || y + oy > size + 10) continue;
      g.beginPath();
      g.moveTo(x + ox, y + oy);
      g.lineTo(x + ox + Math.cos(a) * len, y + oy + Math.sin(a) * len);
      g.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Soft dark patch under the site model, so it sits on the table without needing a shadow map. */
function makeBlobTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  g.filter = "blur(18px)";
  g.fillStyle = "rgba(20,28,25,0.55)";
  g.beginPath();
  (g as any).roundRect?.(44, 44, 168, 168, 44);
  g.fill();
  return new THREE.CanvasTexture(c);
}

export function Terrain({ ground: t, built, streetTrees, tableColor, detail, grass, trees }: {
  ground: Ground; built: BuiltMask; streetTrees: P[]; tableColor: THREE.Color; detail: number; grass: number; trees: number;
}) {
  const tex = useMemo(() => {
    const x = makeDetailTexture();
    x.repeat.set((t.halfX * 2) / 7, (t.halfZ * 2) / 7);
    return x;
  }, [t]);
  const blob = useMemo(makeBlobTexture, []);

  const { top, skirt } = useMemo(() => {
    const N = detail;
    const pos = new Float32Array((N + 1) * (N + 1) * 3), col = new Float32Array((N + 1) * (N + 1) * 3), uv = new Float32Array((N + 1) * (N + 1) * 2);
    const idx: number[] = [];
    const c = new THREE.Color(), dry = new THREE.Color("#a9ad6e"), edge = new THREE.Color("#93a877");
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const [u, v] = squircle((i / N) * 2 - 1, (j / N) * 2 - 1);
      const x = t.cx + u * t.halfX, z = t.cz + v * t.halfZ, k = j * (N + 1) + i;
      pos.set([x, t.heightAt(x, z) - 0.08, z], k * 3);
      uv.set([(u + 1) / 2, (v + 1) / 2], k * 2);
      const n1 = fbm(x * 0.06, z * 0.06, 3), n2 = fbm(x * 0.012 + 40, z * 0.012, 3);
      const lawn = 1 - smooth(0, 34, t.outside(x, z));
      // fresh lawn around the lots, a little drier and paler toward the edge of the model
      c.setRGB(0.29 + 0.1 * n1 + 0.03 * lawn, 0.47 + 0.12 * n1 + 0.04 * lawn, 0.2 + 0.05 * n1);
      c.lerp(dry, smooth(0.4, 0.85, n2) * 0.3 * (1 - lawn));
      c.lerp(edge, (1 - lawn) * 0.25);
      col.set([c.r, c.g, c.b], k * 3);
      if (i < N && j < N) idx.push(k, k + N + 1, k + 1, k + 1, k + N + 1, k + N + 2);
    }
    const top = new THREE.BufferGeometry();
    top.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    top.setAttribute("color", new THREE.BufferAttribute(col, 3));
    top.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    top.setIndex(idx);
    top.computeVertexNormals();

    // the cut edge of the model: one clean band from the ground line down to the table
    const ring: number[] = [];
    for (let i = 0; i < N; i++) ring.push(i);
    for (let j = 0; j < N; j++) ring.push(j * (N + 1) + N);
    for (let i = N; i > 0; i--) ring.push(N * (N + 1) + i);
    for (let j = N; j > 0; j--) ring.push(j * (N + 1));
    const sp: number[] = [];
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k] * 3, b = ring[(k + 1) % ring.length] * 3;
      sp.push(pos[a], pos[a + 1], pos[a + 2], pos[b], pos[b + 1], pos[b + 2], pos[b], BASE_Y, pos[b + 2]);
      sp.push(pos[a], pos[a + 1], pos[a + 2], pos[b], BASE_Y, pos[b + 2], pos[a], BASE_Y, pos[a + 2]);
    }
    const skirt = new THREE.BufferGeometry();
    skirt.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3));
    skirt.computeVertexNormals();
    return { top, skirt };
  }, [t, detail]);

  return (
    <group>
      <mesh geometry={top} receiveShadow>
        <meshStandardMaterial vertexColors map={tex} roughness={1} />
      </mesh>
      <mesh geometry={skirt}>
        <meshStandardMaterial color="#d8d3c6" roughness={1} side={THREE.DoubleSide} />
      </mesh>
      {/* the table: same colour as the horizon, so the model floats on paper */}
      <mesh position={[t.cx, BASE_Y - 0.02, t.cz]} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[6000, 48]} />
        <meshBasicMaterial color={tableColor} toneMapped={false} />
      </mesh>
      <mesh position={[t.cx + 4, BASE_Y, t.cz + 5]} rotation-x={-Math.PI / 2} renderOrder={1}>
        <planeGeometry args={[t.halfX * 2 * 1.55, t.halfZ * 2 * 1.55]} />
        <meshBasicMaterial map={blob} transparent opacity={0.5} depthWrite={false} toneMapped={false} color="#141c19" />
      </mesh>
      {grass > 0 && <Grass t={t} built={built} count={grass} />}
      <Vegetation t={t} built={built} streetTrees={streetTrees} density={trees} />
    </group>
  );
}

/** Instanced grass tufts near the lots. Only drawn on the highest quality tier. */
function Grass({ t, built, count }: { t: Ground; built: BuiltMask; count: number }) {
  const mesh = useRef<THREE.InstancedMesh>(null!);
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

  const items = useMemo(() => {
    const r = rng(21);
    const out: { x: number; y: number; z: number; s: number; rot: number; tone: number }[] = [];
    const reach = 26;
    let guard = 0;
    while (out.length < count && guard++ < count * 12) {
      const x = t.rect.x0 - reach + r() * (t.rect.x1 - t.rect.x0 + reach * 2);
      const z = t.rect.z0 - reach + r() * (t.rect.z1 - t.rect.z0 + reach * 2);
      if (!t.inside(x, z, 3) || built(x, z)) continue;
      if (r() > 1 - t.outside(x, z) / reach) continue; // thin out with distance
      out.push({ x, y: t.heightAt(x, z) - 0.1, z, s: 0.8 + r() * 1.1, rot: r() * 6.283, tone: r() });
    }
    return out;
  }, [t, built, count]);

  useLayoutEffect(() => {
    if (!mesh.current) return;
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

  const visible = useStore((s) => s.layers.grass);
  if (!items.length) return null;
  return (
    <instancedMesh key={items.length} ref={mesh} args={[geometry, undefined, items.length]} frustumCulled={false} visible={visible}>
      <meshStandardMaterial vertexColors roughness={1} side={THREE.DoubleSide} />
    </instancedMesh>
  );
}

function blockBoxes(blocks: Block[]) {
  return blocks
    .filter((b) => b.lots.length)
    .map((b) => {
      const pts = b.lots.flatMap((l) => l.polygon);
      const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
      return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs), y: Math.min(...b.lots.map((l) => l.elevation)) };
    });
}

/** Older projects without road data: concrete plinths and asphalt around each block, with dashed centre lines in the gaps. */
export function SiteRoads({ blocks }: { blocks: Block[] }) {
  const boxes = useMemo(() => blockBoxes(blocks).sort((a, b) => a.z0 - b.z0), [blocks]);
  const dashes = useMemo(() => {
    const out: [number, number, number][] = [];
    for (let i = 0; i < boxes.length - 1; i++) {
      const gap = boxes[i + 1].z0 - boxes[i].z1;
      if (gap < 6) continue;
      const z = (boxes[i].z1 + boxes[i + 1].z0) / 2;
      const x0 = Math.min(boxes[i].x0, boxes[i + 1].x0) - 6, x1 = Math.max(boxes[i].x1, boxes[i + 1].x1) + 6;
      for (let x = x0; x < x1; x += 6) out.push([x, (boxes[i].y + boxes[i + 1].y) / 2, z]);
    }
    return out;
  }, [boxes]);

  return (
    <group>
      {boxes.map((b, i) => (
        <group key={i}>
          <mesh position={[(b.x0 + b.x1) / 2, b.y + 0.01, (b.z0 + b.z1) / 2]} receiveShadow>
            <boxGeometry args={[b.x1 - b.x0 + 12, 0.1, b.z1 - b.z0 + 12]} />
            <meshStandardMaterial color="#4a4e54" roughness={0.95} />
          </mesh>
          <mesh position={[(b.x0 + b.x1) / 2, b.y + 0.06, (b.z0 + b.z1) / 2]} receiveShadow>
            <boxGeometry args={[b.x1 - b.x0 + 3, 0.1, b.z1 - b.z0 + 3]} />
            <meshStandardMaterial color="#aeb0aa" roughness={0.9} />
          </mesh>
        </group>
      ))}
      {dashes.map(([x, y, z], i) => (
        <mesh key={i} position={[x, y + 0.07, z]}>
          <boxGeometry args={[3, 0.05, 0.25]} />
          <meshStandardMaterial color="#e8e3c8" roughness={0.8} />
        </mesh>
      ))}
    </group>
  );
}

/** A frame of trees around the site and palms along its streets. Far fewer than before: the lots are the subject. */
function Vegetation({ t, built, streetTrees, density }: { t: Ground; built: BuiltMask; streetTrees: P[]; density: number }) {
  const showTrees = useStore((s) => s.layers.trees);
  const trees = useMemo(() => {
    const r = rng(7);
    const out: TreeSpot[] = [];
    const tree = (x: number, z: number, kind: TreeKind, s: number) => out.push({ x, y: t.heightAt(x, z) - 0.15, z, s, rot: r() * Math.PI * 2, tint: r(), kind });
    const want = Math.round(Math.min(260, 90 + (t.halfX + t.halfZ) * 0.35) * density);
    for (let i = 0; i < 6000 && out.length < want; i++) {
      const x = t.cx + (r() * 2 - 1) * t.halfX, z = t.cz + (r() * 2 - 1) * t.halfZ;
      if (!t.inside(x, z, 7)) continue;
      if (built(x, z) || built(x + 3, z) || built(x - 3, z) || built(x, z + 3) || built(x, z - 3)) continue;
      const d = t.outside(x, z);
      if (d < 5 || slopeAt(t, x, z) > 0.7) continue;
      // groves, denser toward the edge so the middle stays open
      const forest = fbm(x * 0.03 + 9, z * 0.03 - 4, 3);
      if (r() > (0.1 + forest * 0.7) * smooth(4, 30, d)) continue;
      const kind: TreeKind = forest < 0.45 && r() < 0.35 ? "shrub" : r() < 0.22 ? "palm" : "broad";
      tree(x, z, kind, kind === "shrub" ? 0.8 + r() * 0.9 : kind === "palm" ? 0.85 + r() * 0.3 : 0.7 + r() * 0.55);
    }
    // coconut palms along the subdivision's streets
    for (const [x, z] of streetTrees) tree(x, z, "palm", 0.8 + r() * 0.2);
    return out;
  }, [t, built, streetTrees, density]);
  return <Forest spots={trees} visible={showTrees} />;
}
