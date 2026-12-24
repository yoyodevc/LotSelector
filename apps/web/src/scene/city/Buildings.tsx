// Towers, flats, shops and offices. Every building is an instance of one of three plain solids; floors, bays,
// glass, balconies' shade, shopfronts and lit windows are drawn by one shader that knows the real size of each wall.
// Window grids are filtered exactly, so a skyline a kilometre away stays calm instead of shimmering.
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { withAtmosphere } from "../atmos";
import type { Beacon, Mass, Slab } from "./plan";
import { MIRROR } from "./Sea";
import { SKY_GLSL } from "../Daylight";

/** Unit solids: footprint -0.5..0.5, height 0..1. aU runs along each wall, aLen holds the wall's length as (x share, z share). */
function solid(shape: 0 | 1 | 2, rows: number) {
  const pos: number[] = [], nor: number[] = [], u: number[] = [], len: number[] = [], idx: number[] = [];
  let ring: [number, number][];
  if (shape === 0) ring = [[-0.5, 0.5], [0.5, 0.5], [0.5, -0.5], [-0.5, -0.5]];
  else if (shape === 1) { const c = 0.5, k = 0.34; ring = [[-k, c], [k, c], [c, k], [c, -k], [k, -c], [-k, -c], [-c, -k], [-c, k]]; }
  else ring = Array.from({ length: 28 }, (_, i) => [Math.sin((i / 28) * Math.PI * 2) * 0.5, Math.cos((i / 28) * Math.PI * 2) * 0.5]);
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
    const nx = -dz / l, nz = dx / l;
    const na = shape === 2 ? [a[0] * 2, a[1] * 2] : [-nx, -nz], nb = shape === 2 ? [b[0] * 2, b[1] * 2] : [-nx, -nz];
    // outward normal: the ring runs counter-clockwise seen from above, front wall first
    const o = (a[0] + b[0]) * na[0] + (a[1] + b[1]) * na[1] < 0 ? -1 : 1;
    const base = pos.length / 3;
    for (let r = 0; r <= rows; r++) for (const [p, q, t] of [[a, na, 0], [b, nb, 1]] as [number[], number[], number][]) {
      pos.push(p[0], r / rows, p[1]); nor.push(q[0] * o, 0, q[1] * o);
      if (shape === 2) { u.push((i + t) / n); len.push(2.2214, 2.2214); } else { u.push(t); len.push(Math.abs(dx), Math.abs(dz)); }
    }
    for (let r = 0; r < rows; r++) { const k = base + r * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  // roof
  const c = pos.length / 3;
  pos.push(0, 1, 0); nor.push(0, 1, 0); u.push(0); len.push(0, 0);
  for (const p of ring) { pos.push(p[0], 1, p[1]); nor.push(0, 1, 0); u.push(0); len.push(0, 0); }
  for (let i = 0; i < n; i++) idx.push(c, c + 1 + i, c + 1 + ((i + 1) % n));
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("aU", new THREE.Float32BufferAttribute(u, 1));
  g.setAttribute("aLen", new THREE.Float32BufferAttribute(len, 2));
  g.setIndex(idx);
  return g;
}

const SHAPE_VERT = /* glsl */ `
  attribute vec3 iDim; attribute vec4 iStyle;
  void bend(inout vec3 p) {
    p.xz *= mix(1.0, iStyle.z, p.y);
    if (iStyle.w > 0.0) {
      // twist in metres, so a tower that is not square keeps its walls straight at every floor
      float a = iStyle.w * p.y, c = cos(a), s = sin(a);
      vec2 m = p.xz * iDim.xz; m = mat2(c, -s, s, c) * m; p.xz = m / iDim.xz;
    }
  }`;

const FACADE_PARS = /* glsl */ `
  varying vec4 vWall; varying vec3 vStyle; varying vec3 vTint; varying float vRoof; varying vec4 vTop; uniform float uNight;
  vec3 wGlow = vec3(0.0); float wRough = 0.9, wGlass = 0.0; vec3 wSheen = vec3(1.0); vec2 wTilt = vec2(0.0);
  float wh(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  /** Which rooms are lit. Far away, where a pixel spans many windows, whole groups light up together so towers keep their sparkle. */
  float lit(vec2 c, float seed, float share, vec2 fw) {
    float lod = max(0.0, log2(fw.y * 1.8)), l = floor(lod), k = max(-l, floor(log2(fw.x / fw.y) + 0.5));
    vec2 g = vec2(exp2(l + k), exp2(l));
    return mix(step(1.0 - share, wh(floor(c / g) * 0.731 + seed * 19.0 + l * 3.7)), step(1.0 - share, wh(floor(c / (g * 2.0)) * 0.731 + seed * 19.0 + l * 3.7 + 3.7)), fract(lod));
  }
  float lineAtR(float d, float px) { return 1.0 - smoothstep(0.004, 0.004 + px / 6.0, abs(d)); }
  /** Share of a pixel of width w at x that falls in the band a..b of every unit cell. */
  float band(float x, float a, float b, float w) {
    float lo = x - w * 0.5, hi = x + w * 0.5, l = b - a;
    return (floor(hi) * l + clamp(fract(hi) - a, 0.0, l) - floor(lo) * l - clamp(fract(lo) - a, 0.0, l)) / w;
  }`;

const FACADE_COLOR = /* glsl */ `
  {
    float W = vWall.y, y = vWall.z, H = vWall.w, style = floor(vStyle.x + 0.5), seed = vStyle.y;
    vec3 tint = vTint;
    vec3 col = tint;
    if (vRoof > 0.5) {
      // flat roofs: a pale parapet, gravel or planting inside it, a few joints
      vec2 e = vTop.zw - abs(vTop.xy); float rim = min(e.x, e.y), pr = fwidth(rim) + 0.02;
      vec3 deckc = style == 0.0 || style == 5.0 ? vec3(0.20, 0.205, 0.21) : mix(tint * 0.5, vec3(0.30, 0.295, 0.28), 0.55);
      float speck = wh(floor(vTop.xy * 1.6)) * (1.0 - smoothstep(0.2, 0.8, pr));
      if (style == 4.0 && seed > 0.42 && min(vTop.z, vTop.w) > 8.0) {
        vec2 bed = abs(fract((vTop.xy + seed * 40.0) / vec2(14.0, 11.0)) - 0.5);
        deckc = mix(deckc, mix(vec3(0.10, 0.17, 0.045), vec3(0.17, 0.24, 0.07), speck), (1.0 - smoothstep(0.36, 0.36 + pr * 0.08, max(bed.x, bed.y))) * smoothstep(1.8, 1.8 + pr, rim));
      }
      deckc *= 0.92 + 0.14 * speck - 0.10 * lineAtR(fract(vTop.x / 6.0) - 0.5, pr) ;
      col = mix(mix(tint * 0.86, vec3(0.62, 0.61, 0.58), 0.5), deckc, smoothstep(0.5, 0.5 + pr, rim));
      col *= mix(0.72, 1.0, smoothstep(0.5, 1.5, rim) + 1.0 - smoothstep(0.45, 0.5, rim));
    } else if (style == 3.0) {
      col = tint * 0.62;
    } else {
      float fh = 3.8, bw = 1.6; vec4 win = vec4(0.04, 0.96, 0.0, 1.0); // x from, x to, y from, y to
      vec3 wall = tint * 0.66, glass = vec3(0.22, 0.28, 0.32); float litShare = 0.45;
      if (style == 0.0) { fh = 3.9; bw = 1.5; win = vec4(0.035, 0.965, 0.03, 0.97); wall = vec3(0.28, 0.30, 0.31); glass = tint; litShare = 0.30; }
      else if (style == 1.0) { fh = 3.7; bw = 1.7; win = vec4(0.03, 0.97, 0.27, 0.80); litShare = 0.36; }
      else if (style == 2.0) { fh = 3.3; bw = 3.5; win = seed < 0.5 ? vec4(0.16, 0.84, 0.12, 0.84) : vec4(0.22, 0.62, 0.26, 0.84); litShare = 0.38; }
      else if (style == 4.0) { fh = 4.6; bw = 4.8; win = vec4(0.12, 0.88, 0.2, 0.78); litShare = 0.6; }
      else if (style == 5.0) { fh = 3.9; bw = 1.35; win = vec4(0.17, 0.83, 0.03, 0.97); wall = mix(vec3(0.62, 0.62, 0.6), tint, 0.25); glass = tint * 0.8; litShare = 0.28; }
      bool shopfront = (style == 4.0 || style == 2.0 && seed > 0.35 && H < 60.0) && y < 4.6;
      if (shopfront) { fh = 4.6; bw = 4.8; win = vec4(0.05, 0.95, 0.04, 0.68); litShare = 0.92; }
      bw = W / max(1.0, floor(W / bw + 0.5));
      vec2 c = vec2(vWall.x / bw, y / fh), fw = max(fwidth(c), 1e-4), id = floor(c);
      float m = band(c.x, win.x, win.y, fw.x) * band(c.y, win.z, win.w, fw.y);
      m *= step(y, H - 0.7);
      float far_ = smoothstep(0.35, 1.1, max(fw.x, fw.y));             // one pixel now covers a whole window
      float rnd = mix(wh(id + seed * 91.0), 0.5, far_), rnd2 = mix(wh(id * 1.7 + seed * 53.0 + 3.0), 0.5, far_);
      // the thin dark line of each floor slab and window head
      float reveal = band(c.y, win.w - 0.06, win.w, fw.y) * m;
      if (style == 0.0) { float spandrel = band(c.y, 0.0, 0.24, fw.y); glass = mix(glass, glass * 0.62, spandrel); }
      wall *= 0.93 + 0.1 * wh(vec2(floor(y / fh), seed * 37.0));
      // rain streaks and dust: every wall is a little uneven, darkest under the parapet
      wall *= 0.86 + 0.22 * atmN(vec2(vWall.x * 0.55 + seed * 90.0, y * 0.045)) - 0.10 * smoothstep(9.0, 0.0, H - y) * atmN(vec2(vWall.x * 1.7, seed * 31.0));
      if (style == 1.0) wall *= 1.0 - 0.10 * band(vWall.x / (bw * 3.0), 0.0, 0.012, fw.x / 3.0);
      // glass mirrors the sky; some panes have pale blinds behind them
      float blind = smoothstep(0.62, 0.7, rnd2) * (style == 0.0 || style == 5.0 ? 0.22 : 0.55);
      vec3 pane = mix(glass * 0.42, vec3(0.42, 0.40, 0.36), blind * (1.0 - uNight));
      col = mix(wall, pane * (1.0 - 0.45 * reveal), m);
      wGlass = m * mix(1.0, 0.45, blind);
      wSheen = mix(vec3(1.0), tint / max(max(tint.r, tint.g), tint.b), style == 0.0 || style == 5.0 ? 0.65 : 0.0);
      wRough = mix(0.88, 0.22, m);
      wTilt = (vec2(wh(id + 5.1), wh(id + 9.7)) - 0.5) * 0.026 * m * (1.0 - far_);
      if (shopfront) {
        float sign_ = band(c.y, 0.74, 0.94, fw.y) * band(c.x, 0.06, 0.94, fw.x);
        vec3 hue = 0.5 + 0.5 * cos(6.2831 * (wh(vec2(id.x, seed * 17.0)) + vec3(0.0, 0.33, 0.67)));
        col = mix(col, hue * 0.55 + 0.08, sign_ * 0.8);
        wGlow += hue * sign_ * uNight * 0.7;
      }
      // after dark: rooms light up in different whites, offices by whole floors
      float floorOn = style == 0.0 || style == 1.0 || style == 5.0 ? step(0.45, wh(vec2(id.y * 3.1, seed * 71.0))) : 0.5;
      float share = clamp(litShare * (0.55 + 0.8 * floorOn) * (0.7 + 0.6 * wh(vec2(seed * 13.0, 2.0))), 0.0, 1.0);
      float on = lit(c, seed, share, fw);
      vec3 lamp = mix(vec3(1.0, 0.60, 0.27), vec3(0.86, 0.92, 1.0), style == 2.0 || shopfront ? smoothstep(0.8, 0.95, rnd) : smoothstep(0.25, 0.75, rnd));
      wGlow += lamp * on * m * (0.4 + 1.0 * rnd2) * (shopfront ? 1.4 : 1.15) * uNight;
      // a strip of light around the crown of tall towers
      if (H > 90.0) wGlow += mix(vec3(0.3, 0.75, 1.0), vec3(1.0, 0.7, 0.35), step(0.5, fract(seed * 7.3))) * smoothstep(H - 2.6, H - 2.0, y) * uNight * 1.6;
    }
    // streets are narrow: walls darken toward the pavement
    if (H > 7.0 && vRoof < 0.5) col *= mix(0.62, 1.0, smoothstep(0.0, 11.0, y));
    diffuseColor.rgb = col;
  }`;

function facadeMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9 });
  m.onBeforeCompile = (s) => {
    withAtmosphere(s);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>\n${SHAPE_VERT}
        attribute vec3 iTint; attribute float aU; attribute vec2 aLen;
        varying vec4 vWall; varying vec3 vStyle; varying vec3 vTint; varying float vRoof; varying vec4 vTop;`)
      .replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>
        if (iStyle.w > 0.0 && normal.y < 0.5) { float a = iStyle.w * position.y, c = cos(a), s = sin(a); objectNormal.xz = mat2(c, -s, s, c) * objectNormal.xz; }`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        bend(transformed);
        float wallW = length(aLen * iDim.xz);
        vWall = vec4(aU * wallW, wallW, position.y * iDim.y, iDim.y);
        vStyle = iStyle.xyz; vTint = iTint; vRoof = step(0.5, normal.y); vTop = vec4(position.xz * iDim.xz, iDim.xz * 0.5);`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\n${FACADE_PARS}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${FACADE_COLOR}`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = wRough;")
      .replace("#include <fog_pars_fragment>", `#include <fog_pars_fragment>\n${SKY_GLSL}`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        normal = normalize(normal + mat3(viewMatrix) * vec3(wTilt.x, wTilt.y, wTilt.x));`)
      .replace("#include <emissivemap_fragment>", `totalEmissiveRadiance += wGlow;
        if (wGlass > 0.01) {
          // glass mirrors the sky and its clouds, and lower down the blocks across the street
          vec3 v = normalize(vFogVec), n = inverseTransformDirection(normal, viewMatrix), r = reflect(v, n);
          float az = atan(r.z, r.x) * 9.0, top = 0.05 + 0.30 * wh(vec2(floor(az), floor(vStyle.y * 9.0))) * smoothstep(0.0, 60.0, vWall.w) - vWall.z * 0.0011;
          vec3 sky = skyWithClouds(normalize(vec3(r.x, max(r.y, 0.02), r.z)));
          sky = mix(sky, mix(atmHorizon * 0.34, atmZenith * 0.25, 0.4) * (0.8 + 0.4 * wh(vec2(floor(az), 3.0))), 1.0 - smoothstep(top, top + 0.02, r.y));
          float f = 0.34 + 0.66 * pow(clamp(1.0 - dot(-v, n), 0.0, 1.0), 4.0);
          diffuseColor.rgb *= 1.0 - 0.6 * wGlass * f;
          totalEmissiveRadiance += sky * wSheen * wGlass * f * (1.0 - 0.45 * uNight);
        }`);
  };
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\n${SHAPE_VERT}`).replace("#include <begin_vertex>", "#include <begin_vertex>\nbend(transformed);");
  };
  return { m, depth };
}

function Solids({ list, shape, material, depth }: { list: Mass[]; shape: 0 | 1 | 2; material: THREE.Material; depth: THREE.Material }) {
  const mesh = useMemo(() => {
    const g = solid(shape, shape === 1 ? 26 : 1), n = list.length;
    const dim = new Float32Array(n * 3), st = new Float32Array(n * 4), tint = new Float32Array(n * 3);
    const im = new THREE.InstancedMesh(g, material, Math.max(1, n));
    const o = new THREE.Object3D();
    list.forEach((b, i) => {
      o.position.set(b.x, b.y, b.z); o.rotation.y = b.rot; o.scale.set(b.w, b.h, b.d); o.updateMatrix();
      im.setMatrixAt(i, o.matrix);
      dim.set([b.w, b.h, b.d], i * 3); st.set([b.style, b.seed, b.taper, b.twist], i * 4); tint.set(b.color, i * 3);
    });
    g.setAttribute("iDim", new THREE.InstancedBufferAttribute(dim, 3));
    g.setAttribute("iStyle", new THREE.InstancedBufferAttribute(st, 4));
    g.setAttribute("iTint", new THREE.InstancedBufferAttribute(tint, 3));
    im.count = n;
    im.castShadow = im.receiveShadow = true;
    im.customDepthMaterial = depth;
    im.computeBoundingSphere();
    im.raycast = () => {};
    im.layers.enable(MIRROR);
    return im;
  }, [list, shape, material, depth]);
  useEffect(() => () => { mesh.geometry.dispose(); mesh.dispose(); }, [mesh]);
  return list.length ? <primitive object={mesh} /> : null;
}

/** Red lamps on the tallest masts. */
function Beacons({ spots }: { spots: Beacon[] }) {
  const { geometry, material } = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(spots.flatMap((s) => [s.x, s.y, s.z]), 3));
    const m = new THREE.ShaderMaterial({
      uniforms: {}, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
      vertexShader: `varying float vP; void main() { vP = fract(position.x * 0.137 + position.z * 0.071); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = 9.0; }`,
      fragmentShader: `uniform float uNight; uniform vec4 atmMood; varying float vP; void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0; float on = 0.35 + 0.65 * smoothstep(0.2, 1.0, sin(atmMood.w * 2.2 + vP * 6.28));
        gl_FragColor = vec4(vec3(1.0, 0.13, 0.08) * on * uNight * (exp(-d * d * 6.0) * 1.8), 1.0); }`,
    });
    withAtmosphere(m);
    return { geometry: g, material: m };
  }, [spots]);
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);
  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={8} />;
}

function Slabs({ list }: { list: Slab[] }) {
  const ref = useRef<THREE.InstancedMesh>(null!);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const o = new THREE.Object3D();
    list.forEach((b, i) => { o.position.set(b.x, b.y, b.z); o.rotation.y = b.rot; o.scale.set(b.w, 0.32, b.d); o.updateMatrix(); ref.current.setMatrixAt(i, o.matrix); });
    ref.current.instanceMatrix.needsUpdate = true;
    ref.current.computeBoundingSphere();
    ref.current.raycast = () => {};
  }, [list]);
  if (!list.length) return null;
  return (
    <instancedMesh key={list.length} ref={ref} args={[undefined, undefined, list.length]} castShadow receiveShadow>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color="#cfcbc2" roughness={0.85} />
    </instancedMesh>
  );
}

export function Buildings({ masses, slabs, beacons }: { masses: Mass[]; slabs: Slab[]; beacons: Beacon[] }) {
  const mats = useMemo(facadeMaterial, []);
  useEffect(() => () => { mats.m.dispose(); mats.depth.dispose(); }, [mats]);
  const by = useMemo(() => [0, 1, 2].map((s) => masses.filter((m) => m.shape === s)), [masses]);
  return (
    <group>
      {by.map((l, i) => <Solids key={i} list={l} shape={i as 0 | 1 | 2} material={mats.m} depth={mats.depth} />)}
      <Slabs list={slabs} />
      <Beacons spots={beacons} />
    </group>
  );
}
