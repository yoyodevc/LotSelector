// The land the subdivision sits on. The site is a clearing of fresh lawn; around it the land rolls on to the
// horizon as a patchwork of fields and groves, with hills that fade into the haze. One mesh, drawn from the
// middle of the site outwards, so it costs the same as the old site model did.
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { Block } from "../api";
import { useStore } from "../store";
import type { BuiltMask, P } from "./geo";
import { Forest, type TreeKind, type TreeSpot } from "./Forest";
import { CORNER, fbm, rng, smooth, type Ground } from "./ground";

const slopeAt = (t: Ground, x: number, z: number) => {
  const e = 1.5;
  return Math.hypot(t.heightAt(x + e, z) - t.heightAt(x - e, z), t.heightAt(x, z + e) - t.heightAt(x, z - e)) / (2 * e);
};

/** Point on the rounded outline of the site for a direction (angle), as a unit vector stretched by the outline. */
function squircleDir(a: number): [number, number] {
  const u = Math.cos(a), v = Math.sin(a);
  const s = Math.pow(Math.pow(Math.abs(u), CORNER) + Math.pow(Math.abs(v), CORNER), -1 / CORNER);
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

/** Ground material: lawn texture near the site, a quilt of fields with hedgerows further out. */
function makeGroundMaterial(tex: THREE.Texture, t: Ground) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, map: tex, roughness: 1 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uSite = { value: new THREE.Vector4(t.cx, t.cz, t.halfX, t.halfZ) };
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWorldG;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvWorldG = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec3 vWorldG; uniform vec4 uSite;
        float gh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        {
          // distance outside the site's rounded outline, in metres (approximate)
          vec2 q = abs(vWorldG.xz - uSite.xy) / uSite.zw;
          float k = pow(pow(q.x, ${CORNER.toFixed(1)}) + pow(q.y, ${CORNER.toFixed(1)}), ${(1 / CORNER).toFixed(4)});
          float out_ = max(0.0, k - 1.0) * min(uSite.z, uSite.w);
          float fields = smoothstep(14.0, 70.0, out_);
          if (fields > 0.001) {
            // fields: rotated grid of plots of varied size, each its own crop
            float a = 0.42; mat2 R = mat2(cos(a), -sin(a), sin(a), cos(a));
            vec2 p = R * vWorldG.xz;
            vec2 sz = vec2(64.0, 41.0);
            vec2 cell = floor(p / sz);
            p.x += gh(vec2(cell.y, 7.0)) * sz.x; // stagger rows
            cell = floor(p / sz);
            vec2 f = fract(p / sz);
            float h = gh(cell);
            // mostly green: rice paddies, pasture and young crops, with the odd field of ripe grain
            vec3 crop = h < 0.3 ? vec3(0.3, 0.52, 0.16) : h < 0.44 ? vec3(0.62, 0.6, 0.3) : h < 0.66 ? vec3(0.22, 0.42, 0.15) : h < 0.86 ? vec3(0.42, 0.58, 0.22) : vec3(0.36, 0.47, 0.2);
            // crop rows in half the plots
            float rows = step(0.5, gh(cell + 3.1)) * (0.5 + 0.5 * sin((p.y + p.x * 0.2) * 1.9));
            crop *= 1.0 - 0.08 * rows * (1.0 - smoothstep(150.0, 400.0, out_));
            // hedgerows along the plot edges
            vec2 e = min(f, 1.0 - f) * sz;
            float px = max(fwidth(p.x), fwidth(p.y));
            float hedge = 1.0 - smoothstep(0.9, 0.9 + px * 1.5, min(e.x, e.y));
            crop = mix(crop, vec3(0.16, 0.27, 0.12), hedge * 0.85);
            diffuseColor.rgb = mix(diffuseColor.rgb, crop * (0.85 + 0.3 * diffuseColor.g), fields);
          }
        }`);
  };
  return m;
}

export function Terrain({ ground: t, built, streetTrees, detail, grass, trees }: {
  ground: Ground; built: BuiltMask; streetTrees: P[]; detail: number; grass: number; trees: number;
}) {
  const tex = useMemo(makeDetailTexture, []);
  const material = useMemo(() => makeGroundMaterial(tex, t), [tex, t]);
  useEffect(() => () => material.dispose(), [material]);

  const geometry = useMemo(() => {
    // rings of the site outline: dense across the site, then stretching out to the horizon
    const A = detail * 2, inner = Math.round(detail * 0.45), outer = Math.round(detail * 0.3);
    const scales: number[] = [];
    for (let k = 0; k <= inner; k++) scales.push(Math.pow(k / inner, 0.85) * 1.08);
    for (let k = 1; k <= outer; k++) scales.push(1.08 * Math.pow(70, Math.pow(k / outer, 1.15)));
    const R = scales.length;
    const pos = new Float32Array(A * R * 3), col = new Float32Array(A * R * 3), uv = new Float32Array(A * R * 2);
    const idx: number[] = [];
    const c = new THREE.Color(), dry = new THREE.Color("#a3a76a");
    for (let j = 0; j < R; j++) for (let i = 0; i < A; i++) {
      const [u, v] = squircleDir((i / A) * Math.PI * 2);
      const x = t.cx + u * t.halfX * scales[j], z = t.cz + v * t.halfZ * scales[j], k = j * A + i;
      pos.set([x, t.heightAt(x, z) - 0.08, z], k * 3);
      uv.set([x / 7, z / 7], k * 2);
      const n1 = fbm(x * 0.06, z * 0.06, 3), n2 = fbm(x * 0.012 + 40, z * 0.012, 3);
      const lawn = 1 - smooth(0, 34, t.outside(x, z));
      // fresh lawn around the lots, a little drier further out
      c.setRGB(0.25 + 0.1 * n1 + 0.02 * lawn, 0.48 + 0.12 * n1 + 0.04 * lawn, 0.16 + 0.05 * n1);
      c.lerp(dry, smooth(0.4, 0.85, n2) * 0.3 * (1 - lawn));
      col.set([c.r, c.g, c.b], k * 3);
      if (j < R - 1) {
        const a = k, b = j * A + ((i + 1) % A), cc = (j + 1) * A + i, d = (j + 1) * A + ((i + 1) % A);
        idx.push(a, b, cc, b, d, cc);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }, [t, detail]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <group>
      <mesh geometry={geometry} material={material} receiveShadow />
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

  // the country around: trees along the hedgerows of the fields (same grid as the ground shader) and loose groves
  const country = useMemo(() => {
    const r = rng(19);
    const out: TreeSpot[] = [];
    const want = Math.round(340 * density);
    const ca = Math.cos(0.42), sa = Math.sin(0.42), reach = Math.max(t.halfX, t.halfZ) + 520;
    const add = (x: number, z: number, kind: TreeKind, s: number) => {
      const d = t.outside(x, z);
      if (d < 62 || Math.hypot(x - t.cx, z - t.cz) > reach) return;
      out.push({ x, y: t.heightAt(x, z) - 0.2, z, s, rot: r() * Math.PI * 2, tint: r(), kind });
    };
    for (let guard = 0; out.length < want * 0.65 && guard < 4000; guard++) {
      // a run of trees along one hedge: the hedges run along p.y = k * 41 in the rotated field grid
      const row = Math.round((r() * 2 - 1) * reach / 41), px0 = (r() * 2 - 1) * reach, n = 3 + Math.floor(r() * 7);
      const kx = t.cx * ca + t.cz * sa, ky = -t.cx * sa + t.cz * ca; // the site centre, in grid space
      for (let i = 0; i < n; i++) {
        const px = kx + px0 + i * (6 + r() * 4), py = Math.round(ky / 41) * 41 + row * 41 + (r() - 0.5) * 1.2;
        add(ca * px - sa * py, sa * px + ca * py, r() < 0.15 ? "palm" : "broad", 0.9 + r() * 0.6);
      }
    }
    for (let guard = 0; out.length < want && guard < 20000; guard++) {
      const a = r() * Math.PI * 2, dist = 60 + Math.pow(r(), 1.4) * 460;
      const x = t.cx + Math.cos(a) * (t.halfX + dist), z = t.cz + Math.sin(a) * (t.halfZ + dist);
      if (fbm(x * 0.012 - 2, z * 0.012 + 6, 3) < 0.56) continue; // groves, not a carpet
      add(x, z, r() < 0.12 ? "palm" : "broad", 0.9 + r() * 0.7);
    }
    return out;
  }, [t, density]);
  return (
    <>
      <Forest spots={trees} visible={showTrees} />
      <Forest spots={country} visible={showTrees} shadows={false} />
    </>
  );
}
