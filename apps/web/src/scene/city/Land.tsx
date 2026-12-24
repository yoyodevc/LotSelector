// The land from the lots to the mountains across the bay, in one mesh and one shader. The mesh is dense around the
// site and opens up toward the horizon. Lawns, roads with kerbs and lane lines, plazas, beaches and woods are all
// shaded from the maps in landmap.ts, so nothing lies on top of anything else and nothing can flicker or poke through.
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import type { Ground } from "../ground";
import { rng } from "../ground";
import { withAtmosphere } from "../atmos";
import type { CityPlan } from "./plan";
import { roadTexture } from "./landmap";
import { RING } from "./Mountains";
import { RELIEF_PARS } from "./relief";

/** The land as the mesh really is, so everything in the city can be stood exactly on it. */
export interface Surface { xs: Float32Array; zs: Float32Array; h: Float32Array; at(x: number, z: number): number }

export function makeSurface(g: Ground, detail: number): Surface {
  const light = detail < 2, tiny = detail === 0, step = tiny ? 5.5 : light ? 4.5 : 3;
  // even steps across the site's block, then growing toward the horizon
  const axis = (c: number, half: number) => {
    const out: number[] = [];
    const n = Math.ceil(half / step);
    for (let i = 0; i <= n; i++) out.push((i / n) * half);
    let d = step, p = half;
    while (p < RING + 60) {
      d = tiny ? Math.min(d * 1.24, p < half + 260 ? 26 : p < 1500 ? 70 : 340)
        : p < half + 260 ? Math.min(d * 1.12, light ? 16 : 10) : p < 1500 ? Math.min(d * 1.07, light ? 34 : 22) : Math.min(d * 1.12, light ? 190 : 120);
      p += d;
      out.push(p);
    }
    return new Float32Array([...out.slice(1).reverse().map((v) => c - v), ...out.map((v) => c + v)]);
  };
  const [hx, hz] = g.frame.wide ? [g.frame.hu, g.frame.hv] : [g.frame.hv, g.frame.hu];
  const xs = axis(g.cx, hx + 8), zs = axis(g.cz, hz + 8);
  const W = xs.length, H = zs.length, h = new Float32Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) h[j * W + i] = g.heightAt(xs[i], zs[j]);
  const find = (a: Float32Array, v: number) => {
    let lo = 0, hi = a.length - 2;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (a[m] <= v) lo = m; else hi = m - 1; }
    return lo;
  };
  const at = (x: number, z: number) => {
    const i = find(xs, x), j = find(zs, z);
    const u = Math.min(1, Math.max(0, (x - xs[i]) / (xs[i + 1] - xs[i]))), v = Math.min(1, Math.max(0, (z - zs[j]) / (zs[j + 1] - zs[j])));
    const a = h[j * W + i], b = h[j * W + i + 1], c = h[(j + 1) * W + i], d = h[(j + 1) * W + i + 1];
    // the same two triangles the mesh draws
    return u + v < 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
  };
  return { xs, zs, h, at };
}

function surfaceGeometry(s: Surface, cx: number, cz: number) {
  const W = s.xs.length, H = s.zs.length;
  const pos = new Float32Array(W * H * 3), idx = new Uint32Array((W - 1) * (H - 1) * 6);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) pos.set([s.xs[i], s.h[j * W + i], s.zs[j]], (j * W + i) * 3);
  let k = 0;
  for (let j = 0; j < H - 1; j++) for (let i = 0; i < W - 1; i++) {
    // beyond the ring the mountains take over (Mountains.tsx)
    const ex = Math.min(Math.abs(s.xs[i] - cx), Math.abs(s.xs[i + 1] - cx)), ez = Math.min(Math.abs(s.zs[j] - cz), Math.abs(s.zs[j + 1] - cz));
    if (ex * ex + ez * ez > (RING + 20) ** 2) continue;
    const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
    idx.set([a, c, b, b, c, d], k);
    k += 6;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(idx.slice(0, k), 1));
  g.computeVertexNormals();
  return g;
}

// ground detail texture: a close-up of turf (thousands of short blades over darker soil and thatch),
// neutral in colour so the shader decides the hue
export function makeTurfTexture(size = 512) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  g.fillStyle = "#b4b4b0";
  g.fillRect(0, 0, size, size);
  const r = rng(11);
  const wrap = (x: number, y: number, draw: (x: number, y: number) => void) => {
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      if (x + ox < -16 || x + ox > size + 16 || y + oy < -16 || y + oy > size + 16) continue;
      draw(x + ox, y + oy);
    }
  };
  for (let i = 0; i < 260; i++) {
    const x = r() * size, y = r() * size, rad = 6 + r() * 22, v = r() < 0.5 ? 120 + r() * 40 : 200 + r() * 40;
    wrap(x, y, (px, py) => {
      const gr = g.createRadialGradient(px, py, 0, px, py, rad);
      gr.addColorStop(0, `rgba(${v},${v},${v - 8},0.35)`);
      gr.addColorStop(1, `rgba(${v},${v},${v - 8},0)`);
      g.fillStyle = gr;
      g.fillRect(px - rad, py - rad, rad * 2, rad * 2);
    });
  }
  for (let i = 0; i < 24000; i++) {
    const x = r() * size, y = r() * size, len = 2 + r() * 7, a = -Math.PI / 2 + (r() - 0.5) * 1.4;
    const v = 140 + Math.floor(r() * 115);
    g.strokeStyle = `rgba(${v},${v + Math.floor(r() * 8)},${v - Math.floor(r() * 22)},${0.35 + r() * 0.4})`;
    g.lineWidth = 0.5 + r() * 0.9;
    wrap(x, y, (px, py) => { g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.cos(a) * len, py + Math.sin(a) * len); g.stroke(); });
  }
  // red: turf. green and blue: soft blotches, large and small, that replace computed noise in the shaders. All tile.
  const img = g.getImageData(0, 0, size, size).data, out = new Uint8Array(size * size * 4);
  const soft = (cells: number, seed: number) => {
    const rr = rng(seed), v = Float32Array.from({ length: cells * cells }, () => rr());
    return (x: number, y: number) => {
      const fx = (x / size) * cells, fy = (y / size) * cells, i = Math.floor(fx), j = Math.floor(fy), a = fx - i, b = fy - j, s = a * a * (3 - 2 * a), t = b * b * (3 - 2 * b);
      const q = (m: number, n: number) => v[(n % cells) * cells + (m % cells)];
      return (q(i, j) * (1 - s) + q(i + 1, j) * s) * (1 - t) + (q(i, j + 1) * (1 - s) + q(i + 1, j + 1) * s) * t;
    };
  };
  const big = [soft(8, 3), soft(16, 4), soft(32, 5)], small = [soft(32, 6), soft(64, 7), soft(128, 8)];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const k = (y * size + x) * 4;
    out[k] = img[k];
    out[k + 1] = 255 * (big[0](x, y) * 0.55 + big[1](x, y) * 0.28 + big[2](x, y) * 0.17);
    out[k + 2] = 255 * (small[0](x, y) * 0.5 + small[1](x, y) * 0.3 + small[2](x, y) * 0.2);
    out[k + 3] = 255;
  }
  const tex = new THREE.DataTexture(out, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = size > 256 ? 8 : 2;
  tex.needsUpdate = true;
  return tex;
}

const LAND_PARS = /* glsl */ `
  varying vec3 vLand; varying vec3 vLandN;
  uniform sampler2D tRoads, tMask, tFar, tNear, tTurf; uniform vec4 uRect, uNearRect; uniform vec4 uSite; uniform float uSea;
  vec3 landGlow = vec3(0.0); float landRough = 1.0;
  ${RELIEF_PARS}
  float lineAt(float d, float w, float px) { return 1.0 - smoothstep(w, w + px, abs(d)); }`;

const LAND_COLOR = /* glsl */ `
  {
    vec2 p = vLand.xz;
    vec2 uvF = (p - uRect.xy) / uRect.z;
    bool mapped = uvF.x > 0.002 && uvF.y > 0.002 && uvF.x < 0.998 && uvF.y < 0.998;
    vec2 dw = fwidth(p); float px = max(max(dw.x, dw.y), 1e-3);     // metres per pixel
    float close = 1.0 - smoothstep(0.12, 0.6, px);
    vec4 road = mapped ? texture2D(tRoads, uvF) : vec4(30.0, 4.0, 0.0, 30.0);
    vec4 mask = mapped ? texture2D(tMask, uvF) : vec4(0.0, 0.6, 1.0, 1.0);
    float shore = mask.b * 180.0 - 60.0;
    if (!mapped) shore = (vLand.y - uSea) * 6.0;

    // noise at three scales from one picture: n1 blades, n2 metres, n3 tens of metres
    vec4 n1 = texture2D(tTurf, p * 0.145), n3 = texture2D(tTurf, vec2(p.x * 0.8 + p.y * 0.6, p.y * 0.8 - p.x * 0.6) * 0.0023 + 0.31);
    #ifdef LITE
      vec4 n2 = n3.gbra;
    #else
      vec4 n2 = texture2D(tTurf, vec2(p.x * 0.6 - p.y * 0.8, p.y * 0.6 + p.x * 0.8) * 0.0141 + 0.17);
    #endif
    float turf = mix(0.70, n1.r * 1.25, close * 0.85 + 0.15) * (0.74 + 0.52 * n2.b);
    float macro = n3.b * 0.5 + n2.g * 0.5, wide = n3.g;

    // mown grass near the homes, longer grass, dry patches and bare earth further out
    vec3 lawn = mix(vec3(0.058, 0.094, 0.026), vec3(0.108, 0.126, 0.046), smoothstep(0.34, 0.74, macro));
    vec3 meadow = mix(vec3(0.066, 0.092, 0.030), vec3(0.150, 0.142, 0.066), smoothstep(0.36, 0.66, wide * 0.55 + macro * 0.45));
    float bare = smoothstep(0.60, 0.72, n2.g * 0.6 + n3.b * 0.4);
    meadow = mix(meadow, vec3(0.200, 0.158, 0.098), bare * 0.6);
    float out_ = length(p - uSite.xy) - uSite.z, away = smoothstep(-20.0, 260.0, out_);
    vec3 col = mix(lawn, meadow, 0.25 + away * 0.65) * turf * 1.5;

    // woods: dark leafy ground, and on far slopes the whole canopy
    float hill = smoothstep(uSea + 60.0, uSea + 170.0, vLand.y + wide * 40.0);
    float wood = clamp(max(mask.g, hill * 0.5), 0.0, 1.0);
    vec3 canopy = mix(vec3(0.016, 0.028, 0.010), vec3(0.052, 0.074, 0.024), n2.b * n2.b * 1.5);
    col = mix(col, canopy, wood * 0.92);

    // the hills further out take their slopes, shade and colours from the satellite picture
    reliefK = smoothstep(420.0, 1150.0, out_) * smoothstep(20.0, 90.0, shore);
    if (reliefK > 0.0) col = mix(col, farLand(p, vec3(n2.b * 0.6 + n2.g * 0.4)), reliefK);

    // painted: driveways, gardens, squares, courts, and the shade at the foot of buildings and trees
    vec2 uvN = (p - uNearRect.xy) / uNearRect.z;
    vec2 eN = min(uvN, 1.0 - uvN);
    float inNear = smoothstep(0.0, 0.03, min(eN.x, eN.y));
    vec4 paint = vec4(0.0);
    if (mapped && inNear < 1.0) paint = texture2D(tFar, uvF);
    if (inNear > 0.0) paint = mix(paint, texture2D(tNear, uvN), inNear);
    col = mix(col, paint.rgb * (0.70 + 0.34 * n1.r * close + 0.30 * n2.b), paint.a);

    // paved city ground between the buildings
    float urban = mask.r * smoothstep(52.0, 62.0, shore);              // the waterfront stays green
    col = mix(col, vec3(0.24, 0.23, 0.21) * (0.80 + 0.36 * macro), urban * (1.0 - paint.a) * 0.18);

    // roads: footpath, kerb, asphalt and paint, all from the distance to the road edge
    float d = road.r, half_ = road.g, along = road.b > 0.5 ? p.y : p.x;
    if (d < 6.5) {
      // grass wears thin and dusty beside the road
      col = mix(col, vec3(0.170, 0.150, 0.110) * (0.7 + 0.5 * n1.r), (1.0 - smoothstep(3.0, 6.5, d + n2.b * 3.0)) * 0.4 * (1.0 - urban));
      float walkIn = mix(1.3, 0.25, urban), walkOut = mix(3.1, 4.2, urban);
      float walk = smoothstep(walkIn - px, walkIn, d) * (1.0 - smoothstep(walkOut, walkOut + px, d));
      vec3 paving = vec3(0.285, 0.272, 0.246) * (0.80 + 0.36 * n2.b) * (1.0 - 0.18 * close * lineAt(fract(along / 2.4) - 0.5, 0.01, px / 2.4));
      col = mix(col, paving, walk);
      float kerb = (1.0 - smoothstep(0.26, 0.26 + px, d));
      col = mix(col, vec3(0.36, 0.35, 0.325), kerb);
      float tar = 1.0 - smoothstep(-px * 0.5, px * 0.5, d);
      // two worn wheel tracks in each lane, patches of newer tar, stains
      float c = d + half_, lane = half_ > 10.0 ? 4.0 : half_ > 5.5 ? 3.3 : max(half_, 1.0);
      float track = abs(abs(fract(c / lane) - 0.5) - 0.24);
      vec3 asphalt = vec3(0.074, 0.074, 0.076) * (0.78 + 0.34 * n2.g + 0.22 * n3.b) * (0.86 + 0.24 * n1.r * close) * (1.0 + 0.16 * (1.0 - smoothstep(0.04, 0.14, track)));
      asphalt *= 1.0 - 0.22 * smoothstep(0.62, 0.76, n2.g);
      // the shade of the kerb along the gutter
      asphalt *= 0.72 + 0.28 * smoothstep(0.0, 0.7, -d);
      col = mix(col, asphalt, tar);
      landRough = mix(1.0, 0.82, tar);
      float junction = 1.0 - smoothstep(2.0, 5.0, road.a);       // 1 where another road meets this one
      float ink = 0.0, w = 0.075 + px * 0.25;
      float dash = smoothstep(0.42, 0.42 + px / 7.0, abs(fract(along / 7.0) - 0.5) * 2.0);
      if (road.b > 1.5) {
        // a turning circle: one planted island in the middle
        float island = half_ * 0.30;
        float g_ = 1.0 - smoothstep(island, island + px, c);
        col = mix(col, mix(vec3(0.36, 0.35, 0.325), lawn * turf * 1.4, 1.0 - smoothstep(island - 0.35, island - 0.35 + px, c)), g_);
      } else if (half_ > 10.0) {
        // the boulevard: a planted median, two lanes each way
        float median = 1.0 - smoothstep(2.1, 2.1 + px, c);
        ink = max(lineAt(c - 6.6, w, px) * dash, max(lineAt(c - 2.7, w, px), lineAt(c - 10.9, w, px)));
        col = mix(col, mix(vec3(0.36, 0.35, 0.325), lawn * turf * 1.4, 1.0 - smoothstep(1.75, 1.75 + px, c)), median * tar * (1.0 - junction));
        ink *= 1.0 - median;
      } else if (half_ > 5.5) {
        ink = max(lineAt(c - 0.17, w * 0.8, px), max(lineAt(c - 3.3, w, px) * dash, lineAt(c - half_ + 0.4, w, px)));
      } else {
        ink = lineAt(c, w, px) * dash * 0.8;
      }
      // zebra crossings where wide streets meet
      float zebra = step(5.5, half_) * smoothstep(3.2, 3.4, road.a) * (1.0 - smoothstep(6.2, 6.4, road.a)) * step(0.5, fract((road.b > 0.5 ? p.x : p.y) / 1.1));
      ink = max(ink * (1.0 - junction), zebra * (1.0 - smoothstep(0.25, 0.8, px)) * 0.8);
      col = mix(col, vec3(0.52, 0.50, 0.45), ink * tar * (0.55 + 0.45 * n2.b) * (1.0 - 0.55 * smoothstep(0.4, 1.6, px)));
      // street lamps after dark: warm pools along the kerb, no real lights needed
      if (uNight > 0.01) {
        float step_ = 30.0, f = (fract(along / step_) - 0.5) * step_;
        float e = d + 0.6;
        float pool = exp(-(f * f) / 62.0 - (e * e) / 46.0) + 0.30 * exp(-(e * e) / 120.0);
        landGlow += vec3(1.0, 0.62, 0.30) * pool * uNight * (0.60 + 0.5 * urban) * (col * 4.2 + 0.05);
      }
    }

    // the shore: sea wall downtown, sand elsewhere, darker where the waves reach
    float beach = 1.0 - smoothstep(9.0, 26.0, shore + (macro - 0.5) * 10.0);
    if (beach > 0.0) {
      vec3 sand = mix(vec3(0.40, 0.335, 0.235), vec3(0.28, 0.27, 0.245), urban) * (0.80 + 0.3 * n2.b);
      sand *= mix(0.55, 1.0, smoothstep(uSea + 0.1, uSea + 0.9, vLand.y));
      col = mix(col, sand, beach * (1.0 - smoothstep(-0.2, 0.2, 1.0 - max(d, 0.0)) * step(d, 1.0)));
    }
    // low sun shines through the blades when you look toward it
    vec2 ray = normalize(vFogVec.xz + 1e-4), sunward = normalize(atmSunDir.xz + 1e-4);
    float through = max(dot(ray, sunward), 0.0) * atmMood.x * (1.0 - smoothstep(-0.5, 0.5, 4.0 - max(d, 0.0)));
    landGlow += col * atmSunColor * vec3(0.95, 1.0, 0.55) * through * through * 0.55 * (1.0 - reliefK) * (1.0 - urban);
    // the city's glow on the ground after dark, so nothing sinks into black
    landGlow += col * uNight * (vec3(0.10, 0.12, 0.17) + vec3(0.42, 0.27, 0.13) * urban);

    diffuseColor.rgb = col;
  }`;

function makeLandMaterial(g: Ground, plan: CityPlan, mask: THREE.Texture, turf: THREE.Texture, relief: Record<string, THREE.IUniform>) {
  const roads = roadTexture(plan.field);
  const far = plan.paintFar.texture(), near = plan.paintNear.texture();
  const uniforms = {
    tRoads: { value: roads }, tMask: { value: mask }, tFar: { value: far }, tNear: { value: near }, tTurf: { value: turf },
    uRect: { value: new THREE.Vector4(plan.rect.x0, plan.rect.z0, plan.rect.size, 0) },
    uNearRect: { value: new THREE.Vector4(plan.nearRect.x0, plan.nearRect.z0, plan.nearRect.size, 0) },
    uSite: { value: new THREE.Vector4(g.cx, g.cz, Math.hypot(g.halfX, g.halfZ), 0) },
    uSea: { value: g.sea }, ...relief,
  };
  const m = new THREE.MeshStandardMaterial({ roughness: 1 });
  m.defines = { ...m.defines, RELIEF: 1, MATTE: 1 };
  m.onBeforeCompile = (s) => {
    withAtmosphere(s);
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vLand; varying vec3 vLandN;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLand = position; vLandN = normal;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <clipping_planes_pars_fragment>", `#include <clipping_planes_pars_fragment>\nuniform float uNight;\n${LAND_PARS}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${LAND_COLOR}`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = landRough;")
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nif (reliefK > 0.0) normal = normalize(mix(normal, (viewMatrix * vec4(reliefN, 0.0)).xyz, reliefK));")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += landGlow;");
  };
  return { material: m, dispose: () => { m.dispose(); for (const t of [roads, far, near]) t.dispose(); } };
}

export function Land({ ground, plan, mask, surface, turf, relief }: { ground: Ground; plan: CityPlan; mask: THREE.Texture; surface: Surface; turf: THREE.Texture; relief: Record<string, THREE.IUniform> }) {
  const geometry = useMemo(() => surfaceGeometry(surface, ground.cx, ground.cz), [surface, ground]);
  const mat = useMemo(() => makeLandMaterial(ground, plan, mask, turf, relief), [ground, plan, mask, turf, relief]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => mat.dispose(), [mat]);
  return <mesh geometry={geometry} material={mat.material} receiveShadow frustumCulled={false} />;
}
