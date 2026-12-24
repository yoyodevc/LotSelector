// Real grass: a carpet of blades that follows the camera. One instanced draw of N x N clumps on a world grid
// centred where the camera looks, so the cost never grows with the size of the site. Each clump finds its own
// height (ground or lot top), whether it may grow (not on roads) and which lot it is on (to rise with it when
// the lot is picked) from two small textures baked once. Blades shrink away with distance, so the overview
// shows the lawn texture and grass appears as you move in.
import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { withAtmosphere } from "./atmos";
import type { Lot } from "../api";
import { useStore } from "../store";
import { distToEdges, pointInPoly, type BuiltMask } from "./geo";
import type { Ground } from "./ground";

const RES = 0.5; // metres per texel of the baked height and mask textures
const REACH = 60; // the baked area extends this far beyond the lots
const BLADES = 6; // blades per clump

interface StateUniforms { uState: { value: THREE.Texture }; uStateH: { value: number } }

/** Height of the ground (linear filtered) and, per texel, the lot top, lot index and whether grass grows there. */
function bake(lots: Lot[], t: Ground, built: BuiltMask, lotTop: number) {
  const x0 = t.rect.x0 - REACH, z0 = t.rect.z0 - REACH;
  const W = Math.ceil((t.rect.x1 - t.rect.x0 + REACH * 2) / RES), H = Math.ceil((t.rect.z1 - t.rect.z0 + REACH * 2) / RES);
  const ground = new Float32Array(W * H * 4), info = new Float32Array(W * H * 4);
  const boxes = lots.map((l) => {
    const xs = l.polygon.map((p) => p[0]), zs = l.polygon.map((p) => p[1]);
    return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
  });
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = x0 + (i + 0.5) * RES, z = z0 + (j + 0.5) * RES, k = (j * W + i) * 4;
    ground[k] = t.heightAt(x, z);
    let lot = -1;
    for (let n = 0; n < lots.length; n++) {
      const b = boxes[n];
      if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) continue;
      if (pointInPoly(x, z, lots[n].polygon)) { lot = n; break; }
    }
    if (lot >= 0) {
      info[k] = lots[lot].elevation + lotTop;
      info[k + 1] = lot + 1;
      // keep the status band along the lot boundary clear
      info[k + 2] = distToEdges(x, z, lots[lot].polygon) > 0.75 ? 1 : 0;
    } else {
      info[k + 2] = built(x, z) || !t.inside(x, z, 2) ? 0 : 1;
    }
  }
  const mk = (data: Float32Array<ArrayBuffer>, filter: THREE.MagnificationTextureFilter) => {
    const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
    tex.magFilter = filter;
    tex.minFilter = filter;
    tex.needsUpdate = true;
    return tex;
  };
  // float textures can not be filtered on every GPU: the ground height is filtered by hand in the shader
  return { ground: mk(ground, THREE.NearestFilter), info: mk(info, THREE.NearestFilter), rect: new THREE.Vector4(x0, z0, W * RES, H * RES), size: new THREE.Vector2(W, H) };
}

/** One clump: BLADES tapered blades fanned out, in unit size. aBlade.x = 0 at the root, 1 at the tip; aBlade.y = blade number. */
function clumpGeometry() {
  const pos: number[] = [], blade: number[] = [];
  for (let b = 0; b < BLADES; b++) {
    const a = (b / BLADES) * Math.PI * 2 + b * 1.7;
    const r = 0.05 + ((b * 37) % 11) / 11 * 0.12;
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r, w = 0.018;
    const sx = -Math.sin(a) * w, sz = Math.cos(a) * w;
    // two triangles: a tapered quad up to 60%, then a point
    pos.push(cx - sx, 0, cz - sz, cx + sx, 0, cz + sz, cx + sx * 0.7, 0.6, cz + sz * 0.7);
    pos.push(cx - sx, 0, cz - sz, cx + sx * 0.7, 0.6, cz + sz * 0.7, cx - sx * 0.7, 0.6, cz - sz * 0.7);
    pos.push(cx - sx * 0.7, 0.6, cz - sz * 0.7, cx + sx * 0.7, 0.6, cz + sz * 0.7, cx, 1, cz);
    for (const y of [0, 0, 0.6, 0, 0.6, 0.6, 0.6, 0.6, 1]) blade.push(y, b);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aBlade", new THREE.Float32BufferAttribute(blade, 2));
  return g;
}

export function GrassField({ lots, ground: t, built, size, lift, hoverLift, lotTop, uniforms }: {
  lots: Lot[]; ground: Ground; built: BuiltMask; size: number; lift: number; hoverLift: number; lotTop: number; uniforms: StateUniforms;
}) {
  const visible = useStore((s) => s.layers.grass);
  const baked = useMemo(() => bake(lots, t, built, lotTop), [lots, t, built, lotTop]);
  useEffect(() => () => { baked.ground.dispose(); baked.info.dispose(); }, [baked]);

  const spacing = size >= 300 ? 0.3 : 0.36;
  const { geometry, material, centre } = useMemo(() => {
    const g = clumpGeometry();
    const off = new Float32Array(size * size * 2);
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) off.set([i - size / 2, j - size / 2], (j * size + i) * 2);
    g.setAttribute("iOff", new THREE.InstancedBufferAttribute(off, 2));
    g.instanceCount = size * size;
    const centre = { value: new THREE.Vector2() };
    const m = new THREE.MeshStandardMaterial({ roughness: 0.95, side: THREE.DoubleSide });
    m.onBeforeCompile = (s) => {
      withAtmosphere(s);
      Object.assign(s.uniforms, uniforms, {
        uGround: { value: baked.ground }, uInfo: { value: baked.info }, uRect: { value: baked.rect }, uTexSize: { value: baked.size },
        uCentre: centre, uSpacing: { value: spacing }, uHalf: { value: (size * spacing) / 2 },
      });
      s.vertexShader = s.vertexShader
        .replace("#include <common>", `#include <common>
          attribute vec2 iOff; attribute vec2 aBlade;
          uniform sampler2D uGround; uniform sampler2D uInfo; uniform vec4 uRect; uniform vec2 uTexSize;
          uniform vec2 uCentre; uniform float uSpacing; uniform float uHalf;
          uniform sampler2D uState; uniform float uStateH;
          varying vec3 vGrass;
          vec4 lotState(float i) {
            return texture2D(uState, vec2((mod(i, 256.0) + 0.5) / 256.0, (floor(i / 256.0) + 0.5) / uStateH));
          }
          float gh1(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float gn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(gh1(i), gh1(i + vec2(1, 0)), f.x), mix(gh1(i + vec2(0, 1)), gh1(i + vec2(1, 1)), f.x), f.y); }
          float groundAt(vec2 uvT) {
            vec2 p = uvT * uTexSize - 0.5, i = floor(p), f = p - i;
            vec2 px = 1.0 / uTexSize;
            vec2 b = (i + 0.5) * px;
            float a = texture2D(uGround, b).r, c = texture2D(uGround, b + vec2(px.x, 0.0)).r;
            float d = texture2D(uGround, b + vec2(0.0, px.y)).r, e = texture2D(uGround, b + px).r;
            return mix(mix(a, c, f.x), mix(d, e, f.x), f.y);
          }`)
        .replace("#include <beginnormal_vertex>", "vec3 objectNormal = vec3(0.0, 1.0, 0.0);")
        .replace("#include <begin_vertex>", `
          // which world cell this clump stands in: stable as the carpet moves with the camera
          vec2 cell = floor(uCentre / uSpacing) + iOff;
          float h0 = gh1(cell), h1 = gh1(cell + 17.3), h2 = gh1(cell - 9.1);
          vec2 root = (cell + 0.5 + (vec2(h0, h1) - 0.5) * 0.95) * uSpacing;
          vec2 uvT = (root - uRect.xy) / uRect.zw;
          vec4 info = texture2D(uInfo, uvT);
          float grows = info.b * step(0.0, uvT.x) * step(0.0, uvT.y) * step(uvT.x, 1.0) * step(uvT.y, 1.0);
          float y = groundAt(uvT) - 0.06;
          if (info.g > 0.5) {
            vec4 st = lotState(info.g - 1.0);
            y = info.r - 0.02 + st.g * ${lift.toFixed(3)} + st.r * ${hoverLift.toFixed(3)};
          }
          // patches of longer and shorter grass, thinning out toward the edge of the carpet and with distance
          float patchN = gn(root * 0.11) * 0.7 + gn(root * 0.5) * 0.3;
          vec2 rel = abs(root - uCentre);
          float edge = 1.0 - smoothstep(uHalf * 0.72, uHalf * 0.98, max(rel.x, rel.y));
          float dist = distance(vec3(root.x, y, root.y), cameraPosition);
          float fade = edge * (1.0 - smoothstep(38.0, 78.0, dist));
          float tall = (0.16 + 0.26 * patchN + 0.1 * h2) * grows * fade;
          // each blade gets its own height and lean
          float bn = aBlade.y;
          float bh = tall * (0.65 + 0.55 * gh1(cell + bn * 3.7));
          float yaw = h2 * 6.2832;
          float lean = (0.25 + 0.5 * gh1(cell + bn)) * aBlade.x * aBlade.x * bh;
          vec3 transformed = position;
          transformed.xz *= 1.0 + h0 * 0.8;
          float la = yaw + bn * 2.1;
          transformed.xz += vec2(cos(la), sin(la)) * lean;
          transformed.y *= bh;
          float cy = cos(yaw), sy = sin(yaw);
          transformed.xz = mat2(cy, -sy, sy, cy) * transformed.xz;
          transformed += vec3(root.x, y, root.y);
          // colour: dark at the root, sunlit tips, a mix of fresh and drier blades
          vec3 fresh = mix(vec3(0.085, 0.150, 0.035), vec3(0.200, 0.300, 0.080), aBlade.x);
          vec3 dry = mix(vec3(0.150, 0.165, 0.060), vec3(0.310, 0.300, 0.140), aBlade.x);
          float dryness = smoothstep(0.55, 0.95, gn(root * 0.07 + 5.0)) * 0.55 + step(0.97, gh1(cell + bn * 7.1)) * 0.4;
          vGrass = mix(fresh, dry, clamp(dryness, 0.0, 1.0)) * (0.9 + 0.18 * h1);`)
;
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vGrass;")
        .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb = vGrass;")
        // a blade is lit like the lawn it grows from, whichever side of it faces the camera
        .replace("#include <normal_fragment_begin>", "float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;");
    };
    return { geometry: g, material: m, centre };
  }, [size, spacing, baked, uniforms, lift, hoverLift]);
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);

  const mesh = useRef<THREE.Mesh>(null!);
  const ray = useMemo(() => ({ dir: new THREE.Vector3(), plane: 0 }), []);
  const midY = useMemo(() => lots.reduce((s, l) => s + l.elevation, 0) / Math.max(1, lots.length), [lots]);
  useFrame(({ camera }) => {
    if (!mesh.current) return;
    // centre the carpet where the view meets the ground, not too far ahead of the camera
    camera.getWorldDirection(ray.dir);
    // never further ahead than most of the carpet's reach, so the ground right in front is always covered
    const ahead = size * spacing * 0.42;
    let d = ahead;
    if (ray.dir.y < -0.05) d = Math.min(ahead, (camera.position.y - midY) / -ray.dir.y);
    const cx = camera.position.x + ray.dir.x * d, cz = camera.position.z + ray.dir.z * d;
    centre.value.set(cx, cz);
    // from far away blades would only shimmer: skip the draw entirely
    mesh.current.visible = visible && camera.position.y - midY < 90;
  });

  return <mesh ref={mesh} geometry={geometry} material={material} frustumCulled={false} receiveShadow />;
}
