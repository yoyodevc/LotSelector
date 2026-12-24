// The bay: water that mirrors the sky, the clouds and the skyline, with sun glitter, shallows, surf along the
// beaches, a few sails and a cable-stayed bridge to the island.
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ATM, TIME, withAtmosphere } from "../atmos";
import { SKY_GLSL } from "../Daylight";
import type { Ground } from "../ground";
import { rng } from "../ground";
import type { CityPlan } from "./plan";
import type { Street } from "./streets";

/** Things on this layer are also drawn upside down for the water to mirror. */
export const MIRROR = 3;

/** Tiling ripples: slopes of a sum of sine waves whose lengths divide the tile. */
function rippleTexture(n = 256) {
  const r = rng(77), waves = Array.from({ length: 46 }, () => {
    const a = r() * Math.PI * 2, k = 2 + Math.pow(r(), 1.7) * 30;
    const kx = Math.round(Math.cos(a) * k), ky = Math.round(Math.sin(a) * k), l = Math.hypot(kx, ky) || 1;
    return { kx, ky, p: r() * 6.283, a: 1 / Math.pow(l, 0.35) };
  });
  const cos: Float32Array[] = waves.map((w) => {
    const t = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { t[i] = (w.kx * i * 2 * Math.PI) / n; t[n + i] = (w.ky * i * 2 * Math.PI) / n; }
    return t;
  });
  const sx = new Float32Array(n * n), sy = new Float32Array(n * n);
  waves.forEach((w, q) => {
    const l = Math.hypot(w.kx, w.ky) || 1;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const c = Math.cos(cos[q][i] + cos[q][n + j] + w.p) * w.a;
      sx[j * n + i] += (c * w.kx) / l; sy[j * n + i] += (c * w.ky) / l;
    }
  });
  const d = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) d.set([128 + sx[i] * 36, 128 + sy[i] * 36, 255, 255], i * 4);
  const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

const SEA_VERT = /* glsl */ `
  uniform mat4 mirrorMatrix;
  varying vec3 vWorld; varying vec4 vMirror;
  #include <common>
  #include <fog_pars_vertex>
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vMirror = mirrorMatrix * wp;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const SEA_FRAG = /* glsl */ `
  uniform sampler2D tMask, tWaves, tMirror, tMirrorDepth; uniform vec2 uClip; uniform vec4 uRect; uniform float uNight, uMirror;
  varying vec3 vWorld; varying vec4 vMirror;
  #include <common>
  #include <fog_pars_fragment>
  ${SKY_GLSL}
  vec2 slope(vec2 uv) { return texture2D(tWaves, uv).xy * 2.0 - 1.0; }
  void main() {
    vec2 p = vWorld.xz; float t = atmMood.w;
    vec3 v = vWorld - cameraPosition; float dist = length(v); v /= dist;
    vec2 uvF = (p - uRect.xy) / uRect.z;
    vec2 e = min(uvF, 1.0 - uvF); float mapped = smoothstep(0.0, 0.04, min(e.x, e.y));
    float deep = mix(60.0, 60.0 - texture2D(tMask, clamp(uvF, 0.001, 0.999)).b * 180.0, mapped); // metres out from the shore

    // chop, waves and swell; far away only the long swell is left and the rest becomes a rougher mirror
    float fade = 1.0 / (1.0 + dist * dist * 1.6e-6);
    vec2 s = slope(p / 23.0 + vec2(t * 0.021, t * 0.013)) * 0.055 * fade
           + slope(vec2(p.x * 0.8 - p.y * 0.6, p.x * 0.6 + p.y * 0.8) / 83.0 + vec2(-t * 0.009, t * 0.011)) * 0.060 * (0.35 + 0.65 * fade)
           + slope(vec2(p.x * 0.6 + p.y * 0.8, -p.x * 0.8 + p.y * 0.6) / 397.0 + vec2(t * 0.0032, -t * 0.0021)) * 0.030 * (0.4 + 0.6 * fade);
    float gust = atmN(p * 0.0042 + vec2(t * 0.004, 0.0)) * 0.6 + atmN(p * 0.0013 - t * 0.002) * 0.6; // cat's paws: darker and brighter lanes
    s *= 0.55 + 0.75 * gust;
    s *= smoothstep(-2.0, 30.0, deep) * 0.8 + 0.2;
    vec3 n = normalize(vec3(-s.x, 1.0, -s.y));
    float c = clamp(dot(-v, n), 0.0, 1.0);
    float fres = 0.02 + 0.98 * pow(1.0 - c, 5.0);
    fres = min(fres, 0.78) * (0.86 + 0.14 * gust);

    // light coming back out of the water: green over the sand, blue further out
    float day = 1.0 - uNight;
    vec3 sun = mix(vec3(1.0), atmSunColor, 0.5) * mix(1.0, 0.62, atmMood.x) * day;
    vec3 body = mix(vec3(0.115, 0.255, 0.215), vec3(0.018, 0.092, 0.118), smoothstep(2.0, 38.0, deep));
    body = mix(body, vec3(0.006, 0.048, 0.080), smoothstep(30.0, 60.0, deep));
    body *= sun * (0.86 + 0.22 * gust);
    body += vec3(0.003, 0.008, 0.016) * uNight;

    vec3 r = reflect(v, n);
    r.y = abs(r.y) + 0.03 + 0.05 * (1.0 - fade); r = normalize(r);
    vec3 sky = skyWithClouds(r);
    #ifdef MIRRORED
      // the skyline, pulled down into streaks by the waves
      vec2 m = vMirror.xy / vMirror.w;
      vec4 refl = vec4(0.0); float j = atmH(gl_FragCoord.xy);
      for (int i = 0; i < 6; i++) {
        float k = (float(i) + j) / 6.0;
        vec2 q = m + vec2(s.x * 0.35 * (k - 0.5), -k * k * (0.030 + 0.10 * uNight) + s.y * 0.30);
        // only what stands beyond this patch of water: a tower on the near side must not show up in the bay behind it
        float z = uClip.x * uClip.y / (uClip.y - texture2D(tMirrorDepth, q).x * (uClip.y - uClip.x));
        refl += texture2D(tMirror, q) * step(vMirror.w, z);
      }
      refl /= 6.0;
      sky = mix(sky, refl.rgb / max(refl.a, 1e-3), refl.a * uMirror);
    #endif
    vec3 col = mix(body, sky, fres);

    // glitter: the sun on a million small facets
    float sp = max(dot(r, atmSunDir), 0.0);
    float spark = smoothstep(0.62, 1.0, atmN(p * 0.9 + t * 0.9) * atmN(p.yx * 1.37 - t * 0.7) * 1.7);
    float up = smoothstep(-0.03, 0.06, atmSunDir.y);
    col += atmSunColor * up * (pow(sp, 260.0) * 5.0 + pow(sp, 42.0) * (0.22 + 2.6 * spark * fade));
    vec3 moon = normalize(vec3(-atmSunDir.x, 0.42, -atmSunDir.z));
    col += vec3(0.62, 0.74, 1.0) * uNight * pow(max(dot(r, moon), 0.0), 60.0) * (0.10 + 0.7 * spark * fade);

    // surf: lines that roll in, break and slide up the sand
    if (deep < 34.0 && mapped > 0.5) {
      float wob = atmN(p * 0.045) * 9.0 + atmN(p * 0.17) * 3.0;
      float ph = (deep + wob) / 9.0 + t * 0.10;
      float crest = smoothstep(0.80, 0.97, fract(ph)) * (1.0 - smoothstep(0.97, 1.0, fract(ph)));
      float lace = smoothstep(0.35, 0.75, atmN(p * 0.55 + t * 0.12) * 0.6 + atmN(p * 1.7 - t * 0.2) * 0.4);
      float foam = crest * lace * (1.0 - smoothstep(6.0, 26.0, deep)) + (1.0 - smoothstep(-6.0, 3.0, deep + wob * 0.35 - 3.0 + sin(t * 0.5 + wob) * 1.2)) * (0.45 + 0.55 * lace);
      col = mix(col, vec3(0.80, 0.84, 0.84) * (0.12 + 0.88 * day) * mix(1.0, 0.72, atmMood.x), clamp(foam, 0.0, 1.0) * 0.8);
    }
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

function Water({ sea, center, rect, mask, mirror }: { sea: number; center: [number, number]; rect: CityPlan["rect"]; mask: THREE.Texture; mirror: boolean }) {
  const { gl, scene, camera, size } = useThree();
  const { geometry, material, waves } = useMemo(() => {
    const geometry = new THREE.PlaneGeometry(17000, 17000, 24, 24).rotateX(-Math.PI / 2).translate(center[0], sea, center[1]);
    const waves = rippleTexture();
    const material = new THREE.ShaderMaterial({
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...ATM,
        tMask: { value: mask }, tWaves: { value: waves }, tMirror: { value: null }, tMirrorDepth: { value: null }, uClip: { value: new THREE.Vector2(2, 14000) }, uMirror: { value: 1 }, mirrorMatrix: { value: new THREE.Matrix4() },
        uRect: { value: new THREE.Vector4(rect.x0, rect.z0, rect.size, 0) },
      },
      defines: mirror ? { MIRRORED: 1 } : {}, vertexShader: SEA_VERT, fragmentShader: SEA_FRAG, fog: true,
    });
    return { geometry, material, waves };
  }, [sea, center, rect, mask, mirror]);
  useEffect(() => () => { geometry.dispose(); material.dispose(); waves.dispose(); }, [geometry, material, waves]);

  const rt = useMemo(() => (mirror ? new THREE.WebGLRenderTarget(Math.max(1, Math.round(size.width * 0.5)), Math.max(1, Math.round(size.height * 0.5)), { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) }) : null), [mirror, size.width, size.height]);
  useEffect(() => { material.uniforms.tMirror.value = rt?.texture ?? null; material.uniforms.tMirrorDepth.value = rt?.depthTexture ?? null; return () => { rt?.depthTexture?.dispose(); rt?.dispose(); }; }, [rt, material]);
  const tools = useMemo(() => ({ cam: new THREE.PerspectiveCamera(), q: new THREE.Quaternion(), e: new THREE.Vector3(), t: new THREE.Vector3(), c: new THREE.Color() }), []);
  // the skyline is only worth mirroring from where water lies in front of it
  useFrame(() => {
    if (!rt || !mirror) return;
    const { cam, e, t, c } = tools;
    camera.updateMatrixWorld();
    e.setFromMatrixPosition(camera.matrixWorld);
    if (e.y <= sea) return;
    t.set(0, 0, -1).transformDirection(camera.matrixWorld);
    cam.position.set(e.x, 2 * sea - e.y, e.z);
    cam.up.set(0, 1, 0).applyQuaternion(camera.getWorldQuaternion(tools.q));
    cam.up.y *= -1;
    cam.lookAt(e.x + t.x, 2 * sea - e.y - t.y, e.z + t.z);
    cam.updateMatrixWorld();
    cam.projectionMatrix.copy(camera.projectionMatrix);
    cam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    cam.layers.set(MIRROR);
    (material.uniforms.uClip.value as THREE.Vector2).set((camera as THREE.PerspectiveCamera).near, (camera as THREE.PerspectiveCamera).far);
    (material.uniforms.mirrorMatrix.value as THREE.Matrix4).set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    const old = gl.getRenderTarget(), redraw = gl.shadowMap.needsUpdate, alpha = gl.getClearAlpha();
    gl.getClearColor(c);
    gl.shadowMap.needsUpdate = false;
    gl.setRenderTarget(rt);
    gl.setClearColor(0x000000, 0);
    gl.clear();
    gl.render(scene, cam);
    gl.setRenderTarget(old);
    gl.setClearColor(c, alpha);
    gl.shadowMap.needsUpdate = redraw;
  });
  return <mesh geometry={geometry} material={material} frustumCulled={false} onUpdate={(m) => (m.raycast = () => {})} />;
}

const tinted = (g: THREE.BufferGeometry, color: string) => {
  const geo = g.index ? g.toNonIndexed() : g, c = new THREE.Color(color), n = geo.attributes.position.count;
  geo.deleteAttribute("uv");
  geo.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3));
  return geo;
};
/** A hull from a plan outline: pointed bow at +x, flared up from the keel. */
function hull(L: number, B: number, H: number, color: string) {
  const ring = [[-0.5, -0.38], [0.12, -0.5], [0.36, -0.3], [0.5, 0], [0.36, 0.3], [0.12, 0.5], [-0.5, 0.38]];
  const pos: number[] = [], v = (i: number, top: boolean) => { const [x, z] = ring[i % ring.length]; return top ? [x * L, H, z * B] : [x * L * 0.9 - L * 0.02, -0.6, z * B * 0.62]; };
  for (let i = 0; i < ring.length; i++) { const a = v(i, false), b = v(i + 1, false), c = v(i + 1, true), d = v(i, true); pos.push(...a, ...d, ...b, ...b, ...d, ...c); }
  for (let i = 1; i < ring.length - 1; i++) pos.push(...v(0, true), ...v(i + 1, true), ...v(i, true));
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return tinted(g, color);
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: string) => tinted(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), c);
/** The V of white water a moving boat leaves behind. */
function wake(L: number, B: number, len: number) {
  const pos: number[] = [];
  for (const s of [1, -1]) pos.push(L * 0.3, 0.12, 0, -len, 0.12, s * (B * 0.5 + len * 0.2), -len * 0.95, 0.12, s * (B * 0.2 + len * 0.12));
  pos.push(-L * 0.4, 0.13, B * 0.3, -L * 0.4, 0.13, -B * 0.3, -len * 1.1, 0.13, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  return tinted(g, "#dfe9ea");
}
function boatModels() {
  const sail = (pts: number[]) => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3)); g.computeVertexNormals(); return tinted(g, "#fbfaf5"); };
  const yacht = mergeGeometries([hull(12, 3.6, 1.1, "#f4f3ee"), box(4.6, 0.7, 2, -0.6, 1.1, 0, "#d9d2c4"), tinted(new THREE.CylinderGeometry(0.07, 0.09, 16, 5).translate(0.8, 9, 0), "#cfd3d6"),
    sail([0.6, 2.6, 0.05, -5.2, 2.6, 0.9, 0.6, 16.4, 0.1]), sail([1.0, 14.4, 0.1, 5.6, 1.8, 0.05, 1.4, 2.2, 0.9]), wake(12, 3.6, 22)])!;
  const ferry = mergeGeometries([hull(42, 11, 3.2, "#f2f2ee"), box(30, 3, 9, -3, 3.2, 0, "#fbfbf8"), box(22, 2.6, 8, -4, 6.2, 0, "#f4f4f0"), box(6, 2.4, 7, 5, 8.8, 0, "#e9eef0"),
    box(29, 1, 9.1, -3, 4.3, 0, "#2b4a5c"), box(21, 0.9, 8.1, -4, 7.2, 0, "#2b4a5c"), box(3, 3.4, 3, -9, 8.8, 0, "#c8553d"), box(42.2, 0.7, 11.1, -1.2, 1.4, 0, "#1f6f78"), wake(42, 11, 120)])!;
  const crates: THREE.BufferGeometry[] = [], tones = ["#b5523b", "#2f6f8f", "#d9a441", "#5d7f55", "#8d8f92", "#7b3f3a", "#cfd2cf"], r = rng(5);
  for (let i = 0; i < 9; i++) for (let k = 0; k < 4; k++) for (let y = 0; y < 2 + Math.floor(r() * 3); y++) crates.push(box(11.5, 2.5, 4.6, -34 + i * 12.4, 9 + y * 2.6, -9.6 + k * 5 + 2, tones[Math.floor(r() * 7)]));
  const cargo = mergeGeometries([hull(170, 26, 9, "#23303b"), hull(170.4, 26.2, 1.4, "#8d3b30"), ...crates, box(14, 22, 22, -62, 9, 0, "#efeee8"), box(8, 5, 26, -61, 27, 0, "#e3e3dd"), box(7, 9, 7, -74, 24, 0, "#c8553d"), wake(170, 26, 330)])!;
  return [yacht, ferry, cargo];
}

function Boats({ ground, light, mirror }: { ground: Ground; light: boolean; mirror: boolean }) {
  const { fleet, meshes, material } = useMemo(() => {
    const f = ground.frame, r = rng(31), models = boatModels();
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide });
    const clear = (u: number, v: number, m: number) => ground.coast(u, v) < -m;
    const fleet: { kind: number; u: number; v: number; a: number; speed: number; reach: number; ph: number }[][] = [[], [], []];
    const add = (kind: number, u: number, v: number, a: number, speed: number, reach: number) => fleet[kind].push({ kind, u, v, a, speed, reach, ph: r() });
    for (let i = 0; i < 900 && fleet[0].length < (light ? 16 : 46); i++) {
      // sails gather off the beach on the left and in the bay past downtown
      const left = r() < 0.6;
      const u = left ? -f.hu - 520 - r() * 700 : -f.hu - 700 + r() * 1700, v = left ? -200 + r() * 1300 : f.hv + 1050 + r() * 900;
      if (clear(u, v, 45)) add(0, u, v, r() * 6.283, 1.1 + r() * 1.6, 90 + r() * 120);
    }
    for (let i = 0; i < 300 && fleet[1].length < 4; i++) { const u = -f.hu - 700 + r() * 1500, v = f.hv + 1150 + r() * 600; if (clear(u, v, 90)) add(1, u, v, r() * 6.283, 5, 260); }
    for (let i = 0; i < 300 && fleet[2].length < 3; i++) { const u = -f.hu - 400 + r() * 2200, v = f.hv + 2050 + r() * 1100; if (clear(u, v, 180)) add(2, u, v, (r() < 0.5 ? 0 : Math.PI) + (r() - 0.5) * 0.6, 4, 500); }
    const meshes = models.map((g, k) => {
      const m = new THREE.InstancedMesh(g, material, Math.max(1, fleet[k].length));
      m.count = fleet[k].length; m.frustumCulled = false; m.raycast = () => {};
      if (mirror) m.layers.enable(MIRROR);
      return m;
    });
    return { fleet, meshes, material };
  }, [ground, light, mirror]);
  const o = useMemo(() => new THREE.Object3D(), []);
  const place = (t: number) => {
    const f = ground.frame;
    fleet.forEach((list, k) => {
      list.forEach((b, i) => {
        // out and back along a long oval, always bow first
        const w = b.speed / b.reach, q = b.ph * 6.283 + t * w, ca = Math.cos(b.a), sa = Math.sin(b.a);
        const lx = Math.cos(q) * b.reach * 0.5, ly = Math.sin(q) * b.reach * 0.2, dx = -Math.sin(q) * 0.5, dy = Math.cos(q) * 0.2;
        const [x, z] = f.toXZ(b.u + lx * ca - ly * sa, b.v + lx * sa + ly * ca), [x1, z1] = f.toXZ(b.u + (lx + dx) * ca - (ly + dy) * sa, b.v + (lx + dx) * sa + (ly + dy) * ca);
        o.position.set(x, ground.sea + 0.1 * Math.sin(t * 0.9 + i), z);
        o.rotation.set(k ? 0 : 0.10 + 0.03 * Math.sin(t * 0.8 + i * 2), Math.atan2(-(z1 - z), x1 - x), 0, "YXZ");
        o.updateMatrix();
        meshes[k].setMatrixAt(i, o.matrix);
      });
      meshes[k].instanceMatrix.needsUpdate = true;
    });
  };
  useLayoutEffect(() => place(TIME.value), [meshes]); // eslint-disable-line react-hooks/exhaustive-deps
  const last = useRef(-1);
  useFrame(() => { if (TIME.value !== last.current) { last.current = TIME.value; place(TIME.value); } });
  useEffect(() => () => { material.dispose(); for (const m of meshes) { m.geometry.dispose(); m.dispose(); } }, [meshes, material]);
  return <>{meshes.map((m, i) => <primitive key={i} object={m} />)}</>;
}

/** A cable-stayed bridge: deck on piers, two pylons and fans of cables that are lit after dark. */
function Bridge({ street, sea, heightAt, mirror }: { street: Street; sea: number; heightAt: (x: number, z: number) => number; mirror: boolean }) {
  const parts = useMemo(() => {
    const p = street.pts, d = street.deck!, y = p.map((q, i) => Math.max(sea + d[i], heightAt(q[0], q[1]) + 0.35));
    const a = p[0], b = p[p.length - 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), tx = (b[0] - a[0]) / L, tz = (b[1] - a[1]) / L, nx = -tz, nz = tx;
    const W = street.half + 1.6, step = L / (p.length - 1);
    const Y = (s: number) => { const k = Math.min(p.length - 1.001, Math.max(0, s / step)), i = Math.floor(k); return y[i] + (y[i + 1] - y[i]) * (k - i); };
    const at = (s: number, off: number, h: number): [number, number, number] => [a[0] + tx * s + nx * off, h, a[1] + tz * s + nz * off];
    const solids: THREE.BufferGeometry[] = [];
    // deck, extruded along the line: road surface, edge beams, underside
    const strip = (o0: number, h0: number, o1: number, h1: number, color: string) => {
      const pos: number[] = [];
      for (let i = 0; i < p.length - 1; i++) {
        const s0 = i * step, s1 = s0 + step;
        const A = at(s0, o0, y[i] + h0), B = at(s1, o0, y[i + 1] + h0), C = at(s1, o1, y[i + 1] + h1), D = at(s0, o1, y[i] + h1);
        pos.push(...A, ...B, ...D, ...D, ...B, ...C);
      }
      const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
      solids.push(tinted(g, color));
    };
    strip(-W + 0.6, 0, W - 0.6, 0, "#4b4e52");
    strip(-0.25, 0.04, 0.25, 0.04, "#d8d4c4");
    for (const s of [1, -1]) { strip(s * (W - 0.6), 0, s * (W - 0.6), 1.1, "#d9d7cf"); strip(s * (W - 0.6), 1.1, s * W, 1.1, "#e3e1d9"); strip(s * W, 1.1, s * W, -2.2, "#cfccc3"); }
    strip(-W, -2.2, W, -2.2, "#8d8c86");
    const post = (s: number, off: number, y0: number, y1: number, w: number, dp: number, lean = 0) => {
      const g = new THREE.BoxGeometry(dp, y1 - y0, w); // dp along the deck, w across it
      const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(tx, 0, tz), new THREE.Vector3(nx * lean, 1, nz * lean).normalize(), new THREE.Vector3(nx, 0, nz));
      const c = at(s, off + (lean * (y1 - y0)) / 2, (y0 + y1) / 2);
      g.applyMatrix4(m.setPosition(c[0], c[1], c[2]));
      solids.push(tinted(g, "#e6e3da"));
    };
    const tops = [L * 0.33, L * 0.67], TOP = 118, cables: number[] = [], lamps: number[] = [];
    for (let s = 30; s < L - 20; s += 46) if (tops.every((q) => Math.abs(q - s) > L * 0.155)) for (const o of [-1, 1]) post(s, o * W * 0.62, Math.min(heightAt(...([at(s, 0, 0)[0], at(s, 0, 0)[2]] as [number, number])), sea) - 3, Y(s) - 2, 1.8, 2.4);
    for (const s of tops) {
      const top = sea + TOP, base = Y(s);
      for (const o of [-1, 1]) {
        post(s, o * (W + 3.6), sea - 12, base + 4, 4.6, 7);
        post(s, o * (W + 3.6), base + 3, top, 3.4, 5, -o * ((W + 1.6) / (top - base)));
      }
      post(s, 0, base - 5, base - 2.3, W * 2 + 10, 5); post(s, 0, top - 24, top - 19, 7, 4.6); post(s, 0, top - 2, top + 5, 5.6, 5.4);
      for (let k = 1; k <= 13; k++) for (const dir of [1, -1]) for (const o of [-1, 1]) {
        const q = s + dir * k * (L * 0.0118), h = top - 3 - (13 - k) * 2.1;
        cables.push(...at(s, o * (W + 3.6 - (W + 1.6) * ((h - base) / (top - base))), h), ...at(q, o * W, Y(q) + 1));
      }
      lamps.push(...at(s, 0, top + 6));
    }
    for (let s = 8; s < L; s += 34) for (const o of [-1, 1]) lamps.push(...at(s, o * (W - 0.4), Y(s) + 7));
    const lines = new THREE.BufferGeometry(); lines.setAttribute("position", new THREE.Float32BufferAttribute(cables, 3));
    const pts = new THREE.BufferGeometry(); pts.setAttribute("position", new THREE.Float32BufferAttribute(lamps, 3));
    const body = mergeGeometries(solids)!; solids.forEach((g) => g.dispose());
    const stone = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
    const lit = (extra: string) => (s: any) => { withAtmosphere(s); s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform float uNight;").replace("#include <color_fragment>", `#include <color_fragment>\n${extra}`); };
    stone.onBeforeCompile = (s) => { withAtmosphere(s); s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform float uNight;").replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += diffuseColor.rgb * vec3(0.40, 0.62, 1.0) * uNight * 0.16;"); };
    const wire = new THREE.LineBasicMaterial({ color: "#eef0ee", transparent: true, opacity: 0.62 });
    wire.onBeforeCompile = lit("diffuseColor.rgb = mix(diffuseColor.rgb * 0.8, vec3(0.45, 0.75, 1.25), uNight); ");
    const glow = new THREE.ShaderMaterial({
      uniforms: { ...ATM }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      vertexShader: `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = clamp(5200.0 / gl_Position.w, 2.5, 26.0); }`,
      fragmentShader: `uniform float uNight; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vec3(1.0, 0.72, 0.38) * exp(-d * d * 5.0) * 1.5 * uNight, 1.0); }`,
    });
    return { body, lines, pts, stone, wire, glow };
  }, [street, sea, heightAt]);
  useEffect(() => () => { for (const k of Object.values(parts)) k.dispose(); }, [parts]);
  const onUpdate = (o: THREE.Object3D) => { o.raycast = () => {}; if (mirror) o.layers.enable(MIRROR); };
  return (
    <group>
      <mesh geometry={parts.body} material={parts.stone} castShadow receiveShadow onUpdate={onUpdate} />
      <lineSegments geometry={parts.lines} material={parts.wire} onUpdate={onUpdate} />
      <points geometry={parts.pts} material={parts.glow} onUpdate={onUpdate} />
    </group>
  );
}

export function Sea({ ground, plan, mask, mirror, light }: { ground: Ground; plan: CityPlan; mask: THREE.Texture; mirror: boolean; light: boolean }) {
  const center = useMemo(() => [ground.cx, ground.cz] as [number, number], [ground]);
  return (
    <group>
      <Water sea={ground.sea} center={center} rect={plan.rect} mask={mask} mirror={mirror} />
      <Bridge street={plan.net.bridge} sea={ground.sea} heightAt={ground.heightAt} mirror={mirror} />
      <Boats ground={ground} light={light} mirror={mirror} />
    </group>
  );
}
