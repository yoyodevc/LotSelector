// Every lot in the project, drawn as one mesh. Status colour and pattern, the setback line and the kerb are
// shaded from per-vertex data; hover, selection, filter fade and lift come from a tiny state texture
// (one texel per lot) that a single frame callback animates. Lot numbers are one instanced draw call.
import { useEffect, useMemo, useRef } from "react";
import { createPortal, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Html, Line } from "@react-three/drei";
import * as THREE from "three";
import { formatPrice, type Lot, type Status } from "../api";
import { useStore, lotMatches, fmtM } from "../store";
import { centroid } from "./geo";
import { NIGHT } from "./glow";
import { withAtmosphere } from "./atmos";
import { OVERLAY } from "./overlay";
import { GrassField } from "./Grass";
import type { Ground } from "./ground";
import type { BuiltMask } from "./geo";

export const THICKNESS = 0.2; // lot pad above the graded ground
export const LIFT = 0.35; // how far a selected lot rises
const HOVER_LIFT = 0.1;
const SKIRT = 1.8; // sides reach this far down so no gap opens on sloping ground

// status colors match the CSS tokens (--av, --re, --so)
export const STATUS_COLORS: Record<Status, string> = { available: "#1e9462", reserved: "#d9890b", sold: "#78838d" };
const STATUS_INDEX: Record<Status, number> = { available: 0, reserved: 1, sold: 2 };
const STATE_W = 256;

export interface PickBox { lotId: number; x: number; y: number; z: number; w: number; h: number; d: number; rot: number }

function buildGeometry(lots: Lot[]) {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = [], dist: number[] = [], kind: number[] = [], stat: number[] = [];
  const c = new THREE.Color();
  lots.forEach((l, i) => {
    const P = l.polygon, n = P.length;
    if (n < 3) return;
    const [cx, cz] = centroid(P);
    const top = l.elevation + THICKNESS, bottom = l.elevation - SKIRT;
    c.set(STATUS_COLORS[l.status]);
    const st = STATUS_INDEX[l.status];
    const v = (x: number, y: number, z: number, nx: number, ny: number, nz: number, d: number, k: number) => {
      pos.push(x, y, z); nor.push(nx, ny, nz); col.push(c.r, c.g, c.b); idx.push(i); dist.push(d); kind.push(k); stat.push(st);
    };
    const tri = (a: number[], da: number, b: number[], db: number, cc: number[], dc: number) => {
      // wind so the face points up
      const up = (b[1] - a[1]) * (cc[0] - a[0]) - (b[0] - a[0]) * (cc[1] - a[1]) > 0;
      const [p, dp, q, dq] = up ? [b, db, cc, dc] : [cc, dc, b, db];
      v(a[0], top, a[1], 0, 1, 0, da, 0); v(p[0], top, p[1], 0, 1, 0, dp, 0); v(q[0], top, q[1], 0, 1, 0, dq, 0);
    };
    // A fan from the centre gives every fragment its exact distance to the lot edge (0 on the edge, h at the centre).
    // That only works when the centre can see every edge; other shapes are triangulated plainly and get no setback line.
    const cross = P.map((a, j) => { const b = P[(j + 1) % n]; return (a[0] - cx) * (b[1] - cz) - (a[1] - cz) * (b[0] - cx); });
    const star = cross.every((x) => Math.abs(x) > 1e-6 && Math.sign(x) === Math.sign(cross[0]));
    if (star) {
      P.forEach((a, j) => {
        const b = P[(j + 1) % n];
        tri([cx, cz], Math.abs(cross[j]) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1), a, 0, b, 0);
      });
    } else {
      for (const f of THREE.ShapeUtils.triangulateShape(P.map((p) => new THREE.Vector2(p[0], p[1])), [])) tri(P[f[0]], 9, P[f[1]], 9, P[f[2]], 9);
    }
    P.forEach((a, j) => {
      const b = P[(j + 1) % n];
      let nx = b[1] - a[1], nz = -(b[0] - a[0]);
      const len = Math.hypot(nx, nz) || 1;
      nx /= len; nz /= len;
      if (((a[0] + b[0]) / 2 - cx) * nx + ((a[1] + b[1]) / 2 - cz) * nz < 0) { nx = -nx; nz = -nz; }
      v(a[0], top, a[1], nx, 0, nz, 0, 1); v(b[0], top, b[1], nx, 0, nz, 0, 1); v(b[0], bottom, b[1], nx, 0, nz, 0, 2);
      v(a[0], top, a[1], nx, 0, nz, 0, 1); v(b[0], bottom, b[1], nx, 0, nz, 0, 2); v(a[0], bottom, a[1], nx, 0, nz, 0, 2);
    });
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("aLot", new THREE.Float32BufferAttribute(idx, 1));
  g.setAttribute("aDist", new THREE.Float32BufferAttribute(dist, 1));
  g.setAttribute("aKind", new THREE.Float32BufferAttribute(kind, 1));
  g.setAttribute("aStatus", new THREE.Float32BufferAttribute(stat, 1));
  g.computeBoundingSphere();
  return g;
}

const STATE_GLSL = /* glsl */ `
  uniform sampler2D uState;
  uniform float uStateH;
  vec4 lotState(float i) {
    return texture2D(uState, vec2((mod(i, ${STATE_W}.0) + 0.5) / ${STATE_W}.0, (floor(i / ${STATE_W}.0) + 0.5) / uStateH));
  }`;

function makeMaterial(uniforms: { uState: { value: THREE.Texture }; uStateH: { value: number } }) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    withAtmosphere(s);
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>
        attribute float aLot; attribute float aDist; attribute float aKind; attribute float aStatus;
        varying float vDist; varying float vKind; varying float vStatus; varying vec3 vLotState; varying vec2 vXZ;
        ${STATE_GLSL}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vec4 lotSt = lotState(aLot);
        if (aKind < 1.5) transformed.y += lotSt.g * ${LIFT.toFixed(2)} + lotSt.r * ${HOVER_LIFT.toFixed(2)};
        vDist = aDist; vKind = aKind; vStatus = aStatus; vLotState = lotSt.rgb; vXZ = position.xz;`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
        uniform float uNight;
        varying float vDist; varying float vKind; varying float vStatus; varying vec3 vLotState; varying vec2 vXZ;
        float lh(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        float ln(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(lh(i), lh(i + vec2(1, 0)), f.x), mix(lh(i + vec2(0, 1)), lh(i + vec2(1, 1)), f.x), f.y); }
        vec3 lotGlow = vec3(0.0);
        float aKindTop(float k) { return 1.0 - smoothstep(1.0, 1.15, k); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        {
          vec3 status = diffuseColor.rgb;
          vec3 base;
          float px = max(fwidth(vXZ.x), fwidth(vXZ.y)); // meters per pixel
          float detail = 1.0 - smoothstep(0.25, 0.7, px); // patterns melt away before they shimmer
          float sel = vLotState.g, hov = vLotState.r, off = vLotState.b;
          if (vKind < 0.5) {
            // a parcel of real lawn: clumpy, uneven, a little sun-bleached in places, lightly washed with its status colour
            float n = ln(vXZ * 0.35) * 0.5 + ln(vXZ * 1.7) * 0.3 + ln(vXZ * 6.0) * 0.2 * detail;
            float dryP = smoothstep(0.55, 0.85, ln(vXZ * 0.09 + 3.0));
            float stripe = 0.5 + 0.5 * sin((vXZ.x * 0.7 + vXZ.y * 0.7) * 1.6); // faint mowing stripes
            vec3 lawn = mix(vec3(0.118, 0.210, 0.050), vec3(0.235, 0.250, 0.095), dryP * 0.5) * (0.8 + 0.34 * n) * (0.97 + 0.05 * stripe * detail);
            // open lots are washed all over in their colour; on taken ones the garden shows and the colour keeps to the edge
            float inner = smoothstep(1.2, 3.4, vDist);
            base = mix(lawn, status * (0.8 + 0.2 * n), vStatus < 0.5 ? 0.36 : mix(vStatus < 1.5 ? 0.62 : 0.55, 0.05, inner));
            detail *= vStatus < 0.5 ? 1.0 : 1.0 - inner;
            if (vStatus > 0.5 && vStatus < 1.5) {
              // reserved: diagonal hatching
              float t = abs(fract((vXZ.x + vXZ.y) * 0.5) - 0.5) * 2.0;
              base *= 1.0 - 0.16 * detail * smoothstep(0.5 - px, 0.5 + px, t);
            } else if (vStatus > 1.5) {
              // sold: dots
              float d = length(fract(vXZ / 1.3) - 0.5) * 1.3;
              base *= 1.0 - 0.16 * detail * (1.0 - smoothstep(0.22 - px, 0.22 + px, d));
            }
            // dashed setback line 1.5 m inside the edge, like string lines on a staked-out plot
            float dash = step(0.45, fract((vXZ.x - vXZ.y) * 0.4));
            float line = 1.0 - smoothstep(0.04, 0.04 + px, abs(vDist - 1.5));
            base = mix(base, vec3(0.9, 0.9, 0.85), 0.3 * line * dash * detail);
            // the boundary: a band in the status colour inside a thin concrete edge strip
            float rim = 1.0 - smoothstep(0.0, 2.2, vDist);
            base += status * rim * 0.1;
            float band = 1.0 - smoothstep(0.55, 0.55 + px * 1.5, vDist);
            vec3 edge = status * 1.15 + 0.03;
            base = mix(base, edge, band * 0.92);
            float kerb = 1.0 - smoothstep(0.1, 0.1 + px, vDist);
            base = mix(base, vec3(0.66, 0.65, 0.6) * (0.9 + 0.2 * n), kerb * 0.9);
            // after dark the edges light up like a lit-up site plan
            lotGlow = (status * 1.4 + 0.1) * (band * (1.0 - kerb) * 1.6 + rim * 0.22) * uNight;
            lotGlow += vec3(0.6, 1.0, 0.9) * (band * 1.8 + rim * 0.3) * sel * (0.35 + uNight);
          } else {
            // the cut side of the plot: soil under a strip of turf
            base = mix(vec3(0.36, 0.3, 0.23) * (0.85 + 0.3 * ln(vXZ * 2.0 + vec2(0.0, vDist))), vec3(0.24, 0.36, 0.13), aKindTop(vKind));
          }
          base = mix(base, base * 1.18 + 0.04, hov); // hover
          base = mix(base, base * 1.08 + 0.03, sel); // selected
          base = mix(base, vec3(0.62, 0.64, 0.6) * (vKind < 0.5 ? 1.0 : 0.8), off * 0.82); // filtered out
          lotGlow *= 1.0 - off * 0.85;
          diffuseColor.rgb = base;
        }`)
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += lotGlow;");
  };
  return m;
}

/** Atlas with one cell per lot number, drawn in Geist Mono once the font has arrived. Cells are drawn at about
 * twice the size they appear on a phone screen, so the numbers stay crisp after filtering. */
const CELL_W = 256, CELL_H = 104, COLS = 16;
function makeLabelAtlas(lots: Lot[]) {
  const rows = Math.max(1, Math.ceil(lots.length / COLS));
  const c = document.createElement("canvas");
  c.width = CELL_W * COLS;
  c.height = CELL_H * rows;
  const g = c.getContext("2d")!;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const font = (px: number) => `700 ${px}px "Geist Mono", ui-monospace, monospace`;
  lots.forEach((l, i) => {
    const x = (i % COLS) * CELL_W + CELL_W / 2, y = Math.floor(i / COLS) * CELL_H + CELL_H / 2;
    let size = 50;
    g.font = font(size);
    let w = g.measureText(l.lotNumber).width;
    if (w > CELL_W - 72) { size *= (CELL_W - 72) / w; g.font = font(size); w = g.measureText(l.lotNumber).width; }
    // a dark pill with a status dot, like the chips in the panels
    const pw = w + 70, ph = 72;
    g.fillStyle = "rgba(16,21,19,0.86)";
    g.beginPath();
    (g as any).roundRect?.(x - pw / 2, y - ph / 2, pw, ph, ph / 2);
    g.fill();
    g.strokeStyle = "rgba(255,255,255,0.22)";
    g.lineWidth = 2;
    g.stroke();
    g.fillStyle = STATUS_COLORS[l.status];
    g.beginPath();
    g.arc(x - pw / 2 + 26, y, 10, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#ffffff";
    g.fillText(l.lotNumber, x + 12, y + 3);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return { texture: t, rows };
}

let fontReady: Promise<unknown> | null = null;
const waitForFont = () => (fontReady ??= (document.fonts?.load?.('500 36px "Geist Mono"') ?? Promise.resolve()).catch(() => undefined));

function LotLabels({ lots, uniforms }: { lots: Lot[]; uniforms: { uState: { value: THREE.Texture }; uStateH: { value: number } } }) {
  const visible = useStore((s) => s.layers.labels);
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);

  const { geometry, material } = useMemo(() => {
    const plane = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = plane.index;
    g.setAttribute("position", plane.attributes.position);
    g.setAttribute("uv", plane.attributes.uv);
    const p = new Float32Array(lots.length * 3), cell = new Float32Array(lots.length * 2), fit = new Float32Array(lots.length), id = new Float32Array(lots.length);
    lots.forEach((l, i) => {
      // on the front yard, between the road and where the house stands
      const [cx, cz] = centroid(l.polygon), [a, b] = l.polygon;
      const fx = (a[0] + b[0]) / 2, fz = (a[1] + b[1]) / 2;
      p.set([fx + (cx - fx) * 0.3, l.elevation + THICKNESS + 0.3, fz + (cz - fz) * 0.3], i * 3);
      cell.set([i % COLS, Math.floor(i / COLS)], i * 2);
      const e = l.polygon.map((a, j) => { const b = l.polygon[(j + 1) % l.polygon.length]; return Math.hypot(b[0] - a[0], b[1] - a[1]); });
      fit[i] = Math.min(e[0], e[1] ?? e[0]) * 0.86;
      id[i] = i;
    });
    g.setAttribute("iPos", new THREE.InstancedBufferAttribute(p, 3));
    g.setAttribute("iCell", new THREE.InstancedBufferAttribute(cell, 2));
    g.setAttribute("iFit", new THREE.InstancedBufferAttribute(fit, 1));
    g.setAttribute("iLot", new THREE.InstancedBufferAttribute(id, 1));
    g.instanceCount = lots.length;
    const m = new THREE.ShaderMaterial({
      uniforms: { ...uniforms, map: { value: null as THREE.Texture | null }, uGrid: { value: new THREE.Vector2(COLS, 1) }, uViewH: { value: 800 } },
      vertexShader: /* glsl */ `
        attribute vec3 iPos; attribute vec2 iCell; attribute float iFit; attribute float iLot;
        uniform vec2 uGrid; uniform float uViewH;
        varying vec2 vUv; varying float vAlpha;
        ${STATE_GLSL}
        void main() {
          vec4 st = lotState(iLot);
          vec3 p = iPos;
          p.y += st.g * ${LIFT.toFixed(2)} + st.r * ${HOVER_LIFT.toFixed(2)};
          vec4 mv = viewMatrix * vec4(p, 1.0);
          float ppm = projectionMatrix[1][1] * uViewH * 0.5 / max(0.001, -mv.z); // CSS pixels per meter at this depth
          float fit = iFit * ppm;
          float w = clamp(fit * 0.8, 52.0, 92.0) / ppm; // never smaller than readable, never bigger than the lot
          vAlpha = smoothstep(14.0, 22.0, fit) * mix(1.0, 0.3, st.b) * (1.0 - st.g); // the selected lot has its own marker
          mv.xy += position.xy * vec2(w, w * ${(CELL_H / CELL_W).toFixed(4)});
          gl_Position = projectionMatrix * mv;
          vUv = vec2((iCell.x + uv.x) / uGrid.x, 1.0 - (iCell.y + 1.0 - uv.y) / uGrid.y);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D map;
        varying vec2 vUv; varying float vAlpha;
        void main() {
          vec4 t = texture2D(map, vUv);
          if (t.a * vAlpha < 0.02) discard;
          gl_FragColor = vec4(t.rgb, t.a * vAlpha);
          #include <colorspace_fragment>
        }`,
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    });
    return { geometry: g, material: m };
  }, [lots, uniforms]);

  useEffect(() => {
    let live = true, tex: THREE.Texture | null = null;
    const paint = () => {
      if (!live) return;
      tex?.dispose();
      const a = makeLabelAtlas(lots);
      tex = a.texture;
      material.uniforms.map.value = tex;
      material.uniforms.uGrid.value.set(COLS, a.rows);
      invalidate();
    };
    paint();
    waitForFont().then(paint);
    return () => { live = false; tex?.dispose(); };
  }, [lots, material, invalidate]);
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);

  material.uniforms.uViewH.value = size.height;
  return createPortal(<mesh geometry={geometry} material={material} visible={visible} frustumCulled={false} renderOrder={10} />, OVERLAY);
}

/** A measurement written on the ground, like on a survey plan: reads from outside the lot, hidden by what stands on it. */
function GroundText({ text, position, normal }: { text: string; position: [number, number, number]; normal: [number, number] }) {
  const tex = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 512; c.height = 128;
    const g = c.getContext("2d")!;
    g.font = '700 76px "Geist Mono", ui-monospace, monospace';
    g.textAlign = "center"; g.textBaseline = "middle";
    g.lineJoin = "round"; g.lineWidth = 16; g.strokeStyle = "rgba(14,20,18,0.75)";
    g.strokeText(text, 256, 68);
    g.fillStyle = "#ffffff";
    g.fillText(text, 256, 68);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }, [text]);
  useEffect(() => () => tex.dispose(), [tex]);
  // the text's "up" points away from the lot
  const rot = Math.atan2(-normal[0], -normal[1]);
  return (
    <group position={position} rotation-y={rot}>
      <mesh rotation-x={-Math.PI / 2} renderOrder={6}>
        <planeGeometry args={[6.4, 1.6]} />
        <meshBasicMaterial map={tex} transparent depthWrite={false} toneMapped={false} polygonOffset polygonOffsetFactor={-4} />
      </mesh>
    </group>
  );
}

const AURA_H = 5.5; // height of the light curtain around the selected lot

/** The selected lot: a curtain of light rises from its edges, with a glowing survey peg at every corner. */
function SelectionAura({ lot }: { lot: Lot }) {
  const invalidate = useThree((s) => s.invalidate);
  const reduced = useMemo(() => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches, []);
  const y0 = lot.elevation + THICKNESS + LIFT;
  const { geometry, material } = useMemo(() => {
    const pos: number[] = [], h: number[] = [], u: number[] = [];
    let run = 0;
    lot.polygon.forEach((a, i) => {
      const b = lot.polygon[(i + 1) % lot.polygon.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const q = (p: number[], hh: number, uu: number) => { pos.push(p[0], 0, p[1]); h.push(hh); u.push(uu); };
      q(a, 0, run); q(b, 0, run + len); q(b, 1, run + len);
      q(a, 0, run); q(b, 1, run + len); q(a, 1, run);
      run += len;
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aH", new THREE.Float32BufferAttribute(h, 1));
    g.setAttribute("aU", new THREE.Float32BufferAttribute(u, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: { uRise: { value: reduced ? 1 : 0 }, uScan: { value: reduced ? 2 : -1 }, uNight: NIGHT, uY: { value: y0 } },
      vertexShader: /* glsl */ `
        attribute float aH; attribute float aU; uniform float uRise; uniform float uY;
        varying float vH; varying float vU;
        void main() {
          vH = aH; vU = aU;
          vec3 p = position; p.y = uY + aH * ${AURA_H.toFixed(1)} * uRise;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uRise; uniform float uScan; uniform float uNight;
        varying float vH; varying float vU;
        void main() {
          float fade = pow(1.0 - vH, 2.2);
          float ribs = 0.75 + 0.25 * smoothstep(0.35, 0.5, abs(fract(vU * 0.5) - 0.5)); // faint vertical ribs
          float scan = exp(-pow((vH - uScan) * 9.0, 2.0)) * (1.0 - vH);
          vec3 col = mix(vec3(0.35, 1.0, 0.82), vec3(1.0), pow(1.0 - vH, 6.0) * 0.7);
          float a = (fade * ribs * mix(0.55, 0.85, uNight) + scan * 0.9) * smoothstep(0.0, 0.15, uRise);
          gl_FragColor = vec4(col, a);
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false,
    });
    return { geometry: g, material: m };
  }, [lot, reduced, y0]);
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);

  // rise once, sweep a band of light up the curtain, then hold still (the map only redraws while it moves)
  const t0 = useRef<number | null>(null);
  useFrame(({ clock }) => {
    if (reduced) return;
    const now = clock.getElapsedTime();
    if (t0.current == null) t0.current = now;
    const t = now - t0.current;
    if (t > 2.6) { material.uniforms.uRise.value = 1; material.uniforms.uScan.value = 2; return; }
    const e = 1 - Math.pow(1 - Math.min(1, t / 0.9), 3);
    material.uniforms.uRise.value = e;
    material.uniforms.uScan.value = -0.1 + (t / 2.2) * 1.3;
    invalidate();
  });
  useEffect(() => { t0.current = null; invalidate(); }, [lot, invalidate]);

  return (
    <group>
      <mesh geometry={geometry} material={material} frustumCulled={false} renderOrder={7} />
      {lot.polygon.map(([x, z], i) => (
        <group key={i} position={[x, y0, z]}>
          <mesh position-y={1.1} castShadow>
            <boxGeometry args={[0.24, 2.2, 0.24]} />
            <meshStandardMaterial color="#f4f2ea" roughness={0.5} />
          </mesh>
          <mesh position-y={2.4}>
            <sphereGeometry args={[0.34, 14, 10]} />
            <meshBasicMaterial color="#7dffd6" toneMapped={false} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

/** Light curtain, tooltip and dimension lines for the one or two lots the buyer is pointing at or has selected. */
function LotAnnotations({ lots }: { lots: Lot[] }) {
  const selectedId = useStore((s) => s.selectedId);
  const hoveredId = useStore((s) => s.focusId ?? s.hoveredId);
  const keyboard = useStore((s) => s.focusId != null);
  const selected = lots.find((l) => l.id === selectedId);
  const hovered = hoveredId !== selectedId ? lots.find((l) => l.id === hoveredId) : undefined;

  const ring = (l: Lot, lift: number) => [...l.polygon, l.polygon[0]].map(([x, z]) => [x, l.elevation + THICKNESS + lift + 0.04, z] as [number, number, number]);

  // dimension lines along the first two edges (frontage, depth), on the ground just outside the lot
  const dims = useMemo(() => {
    if (!selected) return [];
    const [cx, cz] = centroid(selected.polygon);
    return [0, 1].map((i) => {
      const a = selected.polygon[i], b = selected.polygon[(i + 1) % selected.polygon.length];
      const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      let nx = -(b[1] - a[1]), nz = b[0] - a[0];
      const l = Math.hypot(nx, nz) || 1;
      nx /= l; nz /= l;
      if ((mx - cx) * nx + (mz - cz) * nz < 0) { nx = -nx; nz = -nz; }
      const o = 1.3, y = selected.elevation + THICKNESS + LIFT + 0.05;
      return {
        pts: [[a[0] + nx * o, y, a[1] + nz * o], [b[0] + nx * o, y, b[1] + nz * o]] as [number, number, number][],
        ticks: [a, b].map((p) => [[p[0] + nx * 0.6, y, p[1] + nz * 0.6], [p[0] + nx * 2.0, y, p[1] + nz * 2.0]] as [number, number, number][]),
        label: [mx + nx * (o + 1.15), y, mz + nz * (o + 1.15)] as [number, number, number],
        normal: [nx, nz] as [number, number],
        text: fmtM(Math.hypot(b[0] - a[0], b[1] - a[1])),
      };
    });
  }, [selected]);

  return (
    <>
      {selected && <SelectionAura key={selected.id} lot={selected} />}
      {selected && <Line points={ring(selected, LIFT)} color="#d9fff1" lineWidth={2.5} toneMapped={false} />}
      {selected && dims.map((d, i) => (
        <group key={i}>
          <Line points={d.pts} color="#ffffff" lineWidth={1.4} toneMapped={false} />
          {d.ticks.map((t, j) => <Line key={j} points={t} color="#ffffff" lineWidth={1.4} toneMapped={false} />)}
          <GroundText text={d.text} position={d.label} normal={d.normal} />
        </group>
      ))}
      {hovered && (
        <>
          <Line points={ring(hovered, HOVER_LIFT)} color="#ffffff" lineWidth={keyboard ? 3 : 2} toneMapped={false} />
          <Html position={[centroid(hovered.polygon)[0], hovered.elevation + THICKNESS + 3.5, centroid(hovered.polygon)[1]]} center style={{ pointerEvents: "none" }} zIndexRange={[3, 0]}>
            <div className="tooltip">
              <b>LOT {hovered.lotNumber}</b>
              <span>{hovered.areaSqm.toLocaleString()} sqm · {formatPrice(hovered.price)}</span>
            </div>
          </Html>
        </>
      )}
    </>
  );
}

export function Lots({ lots, pickBoxes, grass }: { lots: Lot[]; pickBoxes: PickBox[]; grass?: { ground: Ground; built: BuiltMask; size: number } }) {
  const invalidate = useThree((s) => s.invalidate);
  const reduced = useMemo(() => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches, []);

  // state texture: r hover or keyboard focus, g selected, b filtered out
  const state = useMemo(() => {
    const h = Math.max(1, Math.ceil(lots.length / STATE_W));
    const data = new Float32Array(STATE_W * h * 4), target = new Float32Array(STATE_W * h * 4);
    const texture = new THREE.DataTexture(data, STATE_W, h, THREE.RGBAFormat, THREE.FloatType);
    texture.needsUpdate = true;
    return { data, target, texture, uniforms: { uState: { value: texture as THREE.Texture }, uStateH: { value: h } } };
  }, [lots]);
  useEffect(() => () => state.texture.dispose(), [state]);

  const geometry = useMemo(() => buildGeometry(lots), [lots]);
  const material = useMemo(() => makeMaterial(state.uniforms), [state]);
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);

  // houses sit on top of lots: clicks on a house count for its lot
  const pickGeometry = useMemo(() => {
    const pos: number[] = [], id: number[] = [];
    const index = new Map(lots.map((l, i) => [l.id, i]));
    const box = new THREE.BoxGeometry(1, 1, 1).toNonIndexed(), m = new THREE.Matrix4(), v = new THREE.Vector3();
    for (const b of pickBoxes) {
      const i = index.get(b.lotId);
      if (i == null) continue;
      m.compose(new THREE.Vector3(b.x, b.y + b.h / 2, b.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.rot), new THREE.Vector3(b.w, b.h, b.d));
      const p = box.attributes.position;
      for (let k = 0; k < p.count; k++) { v.fromBufferAttribute(p, k).applyMatrix4(m); pos.push(v.x, v.y, v.z); id.push(i); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aLot", new THREE.Float32BufferAttribute(id, 1));
    return g;
  }, [lots, pickBoxes]);
  useEffect(() => () => pickGeometry.dispose(), [pickGeometry]);

  const dirty = useRef(true);
  useEffect(() => {
    let first = true;
    let prev: unknown[] = [];
    const apply = () => {
      const s = useStore.getState();
      const now = [s.hoveredId, s.focusId, s.selectedId, s.filters];
      if (!first && now.every((x, i) => x === prev[i])) return;
      prev = now;
      lots.forEach((l, i) => {
        state.target[i * 4] = s.hoveredId === l.id || s.focusId === l.id ? 1 : 0;
        state.target[i * 4 + 1] = s.selectedId === l.id ? 1 : 0;
        state.target[i * 4 + 2] = lotMatches(l, s.filters) ? 0 : 1;
      });
      if (first) { state.data.set(state.target); state.texture.needsUpdate = true; first = false; }
      dirty.current = true;
      invalidate();
    };
    apply();
    return useStore.subscribe(apply);
  }, [lots, state, invalidate]);

  // the only per-frame work for lots, and only while something is easing
  useFrame((_, dt) => {
    if (!dirty.current) return;
    const k = reduced ? 1 : 1 - Math.pow(0.0005, Math.min(dt, 0.05));
    let moving = false;
    const { data, target } = state;
    for (let i = 0; i < lots.length * 4; i++) {
      const d = target[i] - data[i];
      if (d === 0) continue;
      if (Math.abs(d) < 0.004) data[i] = target[i];
      else { data[i] += d * k; moving = true; }
    }
    state.texture.needsUpdate = true;
    if (moving) invalidate();
    else dirty.current = false;
  });

  const lotOf = (e: ThreeEvent<MouseEvent>) => {
    const a = (e.object as THREE.Mesh).geometry.attributes.aLot as THREE.BufferAttribute | undefined;
    return a && e.face ? lots[a.getX(e.face.a)]?.id ?? null : null;
  };
  const downOn = useRef<number | null>(null);
  const blocked = () => useStore.getState().modalModelId != null;

  return (
    <>
      <group
        onPointerDown={(e) => { downOn.current = lotOf(e); }}
        onClick={(e) => {
          e.stopPropagation();
          const id = lotOf(e);
          // a drag that happens to end on a lot is not a tap
          if (blocked() || id == null || e.delta > 6 || id !== downOn.current) return;
          const s = useStore.getState();
          if (s.selectedId === id) s.requestView("lot"); // second tap: move in closer
          else s.select(id);
        }}
        onPointerMove={(e) => {
          e.stopPropagation();
          if (blocked() || (e.nativeEvent as PointerEvent).pointerType === "touch") return;
          useStore.getState().hover(lotOf(e));
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          useStore.getState().hover(null);
          document.body.style.cursor = "";
        }}
      >
        <mesh geometry={geometry} material={material} receiveShadow />
        <mesh geometry={pickGeometry}>
          <meshBasicMaterial visible={false} />
        </mesh>
      </group>
      <LotLabels lots={lots} uniforms={state.uniforms} />
      {grass && grass.size > 0 && (
        <GrassField lots={lots} ground={grass.ground} built={grass.built} size={grass.size} lift={LIFT} hoverLift={HOVER_LIFT} lotTop={THICKNESS} uniforms={state.uniforms} />
      )}
      <LotAnnotations lots={lots} />
    </>
  );
}
