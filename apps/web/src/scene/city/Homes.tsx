// The neighbours: five house designs, each in a detailed and a plain version, drawn as instances with their own
// wall and roof colours. Roof ribs, shutters and lit windows come from the shader.
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { withAtmosphere } from "../atmos";
import { ROOFS, WALLS, type HouseSpot } from "./plan";

type V = [number, number, number];
enum Part { wall, roof, trim, glass, wood, base, door }

class Shell {
  pos: number[] = []; nor: number[] = []; part: number[] = [];
  constructor(readonly fine: boolean) {}
  tri(p: Part, a: V, b: V, c: V) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(n[0], n[1], n[2]) || 1;
    for (const q of [a, b, c]) { this.pos.push(...q); this.nor.push(n[0] / l, n[1] / l, n[2] / l); this.part.push(p); }
  }
  quad(p: Part, a: V, b: V, c: V, d: V) { this.tri(p, a, b, c); this.tri(p, a, c, d); }
  box(p: Part, cx: number, y0: number, cz: number, w: number, h: number, d: number, top = true) {
    const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2, y1 = y0 + h;
    this.quad(p, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
    this.quad(p, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
    this.quad(p, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]);
    this.quad(p, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    if (top) this.quad(p, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
  }
  /** Gable roof with its ridge along x, or along z when turned. */
  gable(cx: number, y: number, cz: number, w: number, d: number, rise: number, o = 0.7, turned = false) {
    const m = (x: number, yy: number, z: number): V => (turned ? [cx + z, yy, cz - x] : [cx + x, yy, cz + z]);
    const [hw, hd] = turned ? [d / 2, w / 2] : [w / 2, d / 2], drop = (rise / hd) * o, t = 0.2;
    const x = hw + o, z = hd + o, e = y - drop;
    for (const s of [1, -1]) {
      const f = (a: V, b: V, c: V, dd: V, p: Part) => (s > 0 ? this.quad(p, a, b, c, dd) : this.quad(p, b, a, dd, c));
      f(m(-x, e + t, s * z), m(x, e + t, s * z), m(x, y + rise + t, 0), m(-x, y + rise + t, 0), Part.roof);
      f(m(-x, e, s * z), m(x, e, s * z), m(x, e + t, s * z), m(-x, e + t, s * z), Part.trim);
      // rake boards and the gable wall
      const g = (a: V, b: V, c: V, p: Part) => (s > 0 ? this.tri(p, a, b, c) : this.tri(p, b, a, c));
      g(m(s * hw, y, hd), m(s * hw, y, -hd), m(s * hw, y + rise, 0), Part.wall);
      if (this.fine) for (const q of [1, -1]) f(m(s * x, e, q * z * s), m(s * x, y + rise, 0), m(s * x, y + rise + t, 0), m(s * x, e + t, q * z * s), Part.trim);
    }
  }
  hip(cx: number, y: number, cz: number, w: number, d: number, rise: number, o = 0.7) {
    const x = w / 2 + o, z = d / 2 + o, long = w >= d, r = Math.abs(w - d) / 2, t = 0.18;
    const a: V = [cx - x, y, cz + z], b: V = [cx + x, y, cz + z], c: V = [cx + x, y, cz - z], e: V = [cx - x, y, cz - z];
    const p: V = long ? [cx - r, y + rise, cz] : [cx, y + rise, cz + r], q: V = long ? [cx + r, y + rise, cz] : [cx, y + rise, cz - r];
    if (long) { this.quad(Part.roof, a, b, q, p); this.quad(Part.roof, c, e, p, q); this.tri(Part.roof, b, c, q); this.tri(Part.roof, e, a, p); }
    else { this.tri(Part.roof, a, b, p); this.tri(Part.roof, c, e, q); this.quad(Part.roof, b, c, q, p); this.quad(Part.roof, e, a, p, q); }
    this.box(Part.trim, cx, y - t, cz, x * 2, t, z * 2, false);
  }
  /** A window on the wall facing dir (0 +z, 1 +x, 2 -z, 3 -x). */
  win(dir: number, along: number, y: number, face: number, w: number, h: number, p: Part = Part.glass) {
    const put = (a: number, yy: number, out: number): V => (dir === 0 ? [a, yy, face + out] : dir === 1 ? [face + out, yy, -a] : dir === 2 ? [-a, yy, -face - out] : [-face - out, yy, a]);
    const pane = (q: Part, x0: number, x1: number, y0: number, y1: number, out: number) => this.quad(q, put(x0, y0, out), put(x1, y0, out), put(x1, y1, out), put(x0, y1, out));
    if (this.fine) pane(Part.trim, along - w / 2 - 0.12, along + w / 2 + 0.12, y - 0.12, y + h + 0.12, 0.03);
    pane(p, along - w / 2, along + w / 2, y, y + h, 0.06);
    if (this.fine && p === Part.glass && w > 1) pane(Part.trim, along - 0.035, along + 0.035, y, y + h, 0.08);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("aPart", new THREE.Float32BufferAttribute(this.part, 1));
    return g;
  }
}

function design(k: number, fine: boolean) {
  const s = new Shell(fine), P = Part;
  if (k === 0) {
    // bungalow with a crossing gable over the garage
    s.box(P.base, 0, -1.6, 0, 11.4, 1.9, 9.4); s.box(P.wall, 0, 0.3, 0, 11, 2.8, 9, false); s.gable(0, 3.1, 0, 11, 9, 2.5);
    s.box(P.wall, 3.4, 0.2, 4.6, 4.2, 2.7, 2.4, false); s.gable(3.4, 2.9, 4.2, 4.2, 3.4, 1.5, 0.45, true);
    s.win(0, 3.4, 0.35, 5.8, 3, 2.2, P.door); s.win(0, -3.4, 1.1, 4.5, 2.2, 1.35); s.win(0, -0.4, 0.35, 4.5, 1, 2.2, P.wood);
    for (const d of [1, 3]) { s.win(d, 1.6, 1.1, 5.5, 1.6, 1.2); s.win(d, -2, 1.1, 5.5, 1.2, 1.2); }
    s.win(2, 2.6, 1.1, 4.5, 2, 1.3); s.win(2, -2.6, 1.1, 4.5, 1.4, 1.3);
  } else if (k === 1) {
    // two storeys under a hipped roof, garage to one side
    s.box(P.base, 0, -1.6, 0, 9.4, 1.9, 9.4); s.box(P.wall, 0, 0.3, 0, 9, 5.9, 9, false); s.hip(0, 6.3, 0, 9, 9, 2.3);
    s.box(P.trim, 0, 3.15, 0, 9.16, 0.18, 9.16); s.box(P.wall, 5.6, 0, 0.8, 3.4, 2.7, 6.4, false); s.hip(5.4, 2.85, 0.8, 3.6, 6.4, 1.2, 0.4);
    s.win(0, 5.6, 0.15, 4.0, 2.7, 2.2, P.door); s.win(0, 2.3, 0.9, 4.5, 2, 1.6); s.win(0, -0.6, 0.35, 4.5, 1.1, 2.2, P.wood);
    for (const x of [-2.9, 0, 2.9]) s.win(0, x, 4.0, 4.5, 1.4, 1.35);
    s.win(0, -3, 0.9, 4.5, 1.5, 1.6); s.win(3, 1.8, 1, 4.5, 1.6, 1.4); s.win(3, -2, 4.1, 4.5, 1.4, 1.2); s.win(3, 2, 4.1, 4.5, 1.4, 1.2);
    s.win(1, 0, 4.1, 4.5, 1.6, 1.2); for (const x of [-2.4, 2.4]) { s.win(2, x, 1, 4.5, 1.8, 1.4); s.win(2, x, 4.1, 4.5, 1.5, 1.2); }
    if (fine) { s.box(P.trim, -0.6, 2.75, 5.3, 2.8, 0.16, 1.7); for (const x of [-1.8, 0.6]) s.box(P.trim, x, 0, 6, 0.18, 2.8, 0.18); }
  } else if (k === 2) {
    // two storeys, two gables to the street
    s.box(P.base, 0, -1.6, 0, 10.4, 1.9, 8.8); s.box(P.wall, 0, 0.3, 0, 10, 5.6, 8.4, false); s.gable(0, 5.9, 0, 10, 8.4, 2.6);
    s.box(P.wall, -2.4, 0.3, 4.3, 4.6, 5.6, 1.8, false); s.gable(-2.4, 5.9, 3.6, 4.6, 3.6, 1.9, 0.5, true);
    s.win(0, -2.4, 0.9, 5.2, 2.6, 1.6); s.win(0, -2.4, 3.9, 5.2, 2, 1.5); s.win(0, 1.2, 0.35, 4.2, 1.1, 2.2, P.wood); s.win(0, 3.5, 0.3, 4.2, 2.3, 2.2, P.door);
    s.win(0, 1.4, 4, 4.2, 1.2, 1.3); s.win(0, 3.6, 4, 4.2, 1.2, 1.3);
    for (const d of [1, 3]) for (const y of [1, 4]) s.win(d, 0.4, y, 5, 1.7, 1.3);
    for (const x of [-3, 0, 3]) { s.win(2, x, 1, 4.2, 1.4, 1.3); s.win(2, x, 4, 4.2, 1.2, 1.2); }
    if (fine) s.box(P.roof, 2.4, 2.8, 5, 5, 0.16, 1.9);
  } else if (k === 3) {
    // modern: stacked white boxes, timber screen, roof terrace
    s.box(P.base, 0, -1.6, 0, 11, 1.8, 9.6); s.box(P.wall, 0, 0.2, 0, 10.6, 3.1, 9.2); s.box(P.trim, 0, 3.3, 0, 11, 0.22, 9.6);
    s.box(P.wall, -1.4, 3.5, -0.6, 7.4, 3, 7.4); s.box(P.trim, -1.4, 6.5, -0.4, 8.2, 0.25, 8.6);
    s.win(0, -2.9, 0.45, 4.6, 3.4, 2.4); s.win(0, 0.2, 0.3, 4.6, 1.2, 2.4, P.wood); s.win(0, 3.4, 0.3, 4.6, 2.9, 2.3, P.door);
    s.win(0, -2.9, 3.9, 3.1, 3, 2.1); s.win(0, 0.6, 3.6, 3.1, 1.6, 2.6, P.wood);
    s.win(1, 1, 0.8, 5.3, 2.4, 1.8); s.win(3, 0.6, 3.9, 5.1, 2.6, 1.8); s.win(3, -1, 0.9, 5.3, 2.4, 1.6); s.win(2, 0, 0.5, 4.6, 5, 2.3); s.win(2, 1.4, 4, 4.3, 3, 1.8);
    if (fine) s.quad(P.glass, [2.6, 3.5, 4.4], [5.2, 3.5, 4.4], [5.2, 4.5, 4.4], [2.6, 4.5, 4.4]);
  } else {
    // low hipped house with a deep porch
    s.box(P.base, 0, -1.6, 0.4, 11.6, 1.9, 10); s.box(P.wall, 0, 0.3, -0.6, 11, 2.8, 7.6, false); s.hip(0, 3.3, 0.2, 11, 9.4, 2.7, 0.6);
    for (const x of [-5.2, -1.8, 1.8, 5.2]) s.box(P.trim, x, 0.3, 4.6, 0.24, 2.9, 0.24, false);
    s.win(0, 0, 0.35, 3.2, 1.2, 2.2, P.wood); s.win(0, -3.4, 1, 3.2, 2.2, 1.5); s.win(0, 3.4, 1, 3.2, 2.2, 1.5);
    for (const d of [1, 3]) { s.win(d, 1.8, 1, 5.5, 1.6, 1.3); s.win(d, -1.6, 1, 5.5, 1.4, 1.3); }
    for (const x of [-3, 0.4, 3.4]) s.win(2, x, 1, 4.4, 1.5, 1.3);
  }
  return s.build();
}

function homeMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9 });
  m.onBeforeCompile = (s) => {
    withAtmosphere(s);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>
        attribute float aPart; attribute vec3 iWall; attribute vec3 iRoof; attribute float iSeed;
        varying vec3 vWallC; varying vec3 vRoofC; varying vec3 vAt; varying vec3 vNl; varying vec2 vPart;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vWallC = iWall; vRoofC = iRoof; vAt = position; vNl = normal; vPart = vec2(aPart, iSeed);`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
        uniform float uNight; varying vec3 vWallC; varying vec3 vRoofC; varying vec3 vAt; varying vec3 vNl; varying vec2 vPart;
        vec3 hGlow = vec3(0.0); float hRough = 0.9, hMetal = 0.0;
        float hh(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        {
          float k = floor(vPart.x + 0.5); vec3 col = vWallC * 0.70;
          vec2 fw = fwidth(vAt.xz); float px = max(max(fw.x, fw.y), 1e-3);
          if (k == 0.0) { col *= 0.9 + 0.1 * hh(floor(vAt.xy * 3.0)) * (1.0 - smoothstep(0.1, 0.4, px)); col *= mix(0.72, 1.0, smoothstep(-0.2, 1.6, vAt.y)); }
          else if (k == 1.0) {
            // ribs run down the slope, tile courses across it
            float run = abs(vNl.x) > abs(vNl.z) ? vAt.z : vAt.x, down = vAt.y;
            float keep = 1.0 - smoothstep(0.08, 0.3, px);
            float rib = smoothstep(0.32, 0.5, abs(fract(run / 0.42) - 0.5)), course = smoothstep(0.40, 0.5, abs(fract(down / 0.2) - 0.5));
            col = vRoofC * (0.86 + 0.22 * hh(vec2(floor(run / 0.42), floor(down / 0.2)) + vPart.y * 9.0) * keep);
            col *= 1.0 - (0.30 * rib + 0.22 * course) * keep;
            hRough = 0.75;
          }
          else if (k == 2.0) col = vec3(0.74, 0.73, 0.69);
          else if (k == 3.0) {
            col = vec3(0.16, 0.20, 0.23); hRough = 0.12; hMetal = 0.7;
            vec2 id = floor(vec2(vAt.x + vAt.z, vAt.y) / 2.6);
            float on = step(0.42, hh(id + vPart.y * 57.0));
            hGlow = mix(vec3(1.0, 0.58, 0.24), vec3(1.0, 0.80, 0.56), hh(id + 3.0)) * on * uNight * 1.25;
          }
          else if (k == 4.0) { col = vec3(0.23, 0.13, 0.075) * (0.8 + 0.3 * step(0.5, fract(vAt.x * 5.0 + vAt.z * 5.0))); }
          else if (k == 5.0) col = vec3(0.42, 0.40, 0.36);
          else { col = mix(vec3(0.62, 0.61, 0.58), vRoofC * 0.6, step(0.6, vPart.y)); col *= 0.9 + 0.1 * smoothstep(0.1, 0.2, abs(fract(vAt.y * 2.2) - 0.5)); }
          diffuseColor.rgb = col;
        }`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = hRough;")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = hMetal;")
      .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += hGlow;");
  };
  return m;
}

export function Homes({ spots, heightAt }: { spots: HouseSpot[]; heightAt: (x: number, z: number) => number }) {
  const material = useMemo(homeMaterial, []);
  useEffect(() => () => material.dispose(), [material]);
  const meshes = useMemo(() => {
    const wall = WALLS.map((c) => new THREE.Color(c)), roof = ROOFS.map((c) => new THREE.Color(c));
    const out: THREE.InstancedMesh[] = [], o = new THREE.Object3D();
    for (let k = 0; k < 5; k++) for (const near of [true, false]) {
      const list = spots.filter((s) => s.variant === k && s.near === near);
      if (!list.length) continue;
      const g = design(k, near), n = list.length;
      const w = new Float32Array(n * 3), rf = new Float32Array(n * 3), seed = new Float32Array(n);
      const im = new THREE.InstancedMesh(g, material, n);
      list.forEach((s, i) => {
        o.position.set(s.x, Math.max(s.y, heightAt(s.x, s.z)) + 0.1, s.z);
        o.rotation.y = s.rot;
        o.scale.set(1, 0.96 + s.seed * 0.1, 1);
        o.updateMatrix();
        im.setMatrixAt(i, o.matrix);
        const wc = wall[s.wall], rc = roof[s.roof];
        w.set([wc.r, wc.g, wc.b], i * 3); rf.set([rc.r, rc.g, rc.b], i * 3); seed[i] = s.seed;
      });
      g.setAttribute("iWall", new THREE.InstancedBufferAttribute(w, 3));
      g.setAttribute("iRoof", new THREE.InstancedBufferAttribute(rf, 3));
      g.setAttribute("iSeed", new THREE.InstancedBufferAttribute(seed, 1));
      im.castShadow = im.receiveShadow = true;
      im.computeBoundingSphere();
      im.raycast = () => {};
      out.push(im);
    }
    return out;
  }, [spots, material, heightAt]);
  useEffect(() => () => meshes.forEach((m) => { m.geometry.dispose(); m.dispose(); }), [meshes]);
  return <group>{meshes.map((m, i) => <primitive key={i} object={m} />)}</group>;
}
