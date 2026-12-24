// The mountains across the bay and behind the hills: a ring from where the city's land ends to the horizon, cut into
// slices so only those in view are drawn. Shape, slopes and shadows come from relief.ts.
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { withAtmosphere } from "../atmos";
import type { FarField } from "./relief";
import { RELIEF_PARS } from "./relief";

export const RING = 2900, EDGE = 8150;

export function Mountains({ field, center, uniforms, noise, detail }: { field: FarField; center: [number, number]; uniforms: Record<string, THREE.IUniform>; noise: THREE.Texture; detail: number }) {
  const slices = useMemo(() => {
    const S = 10, across = [22, 40, 88][detail], rows = [16, 26, 54][detail], out: THREE.BufferGeometry[] = [];
    const radius = Array.from({ length: rows + 1 }, (_, j) => RING + (EDGE - RING) * Math.pow(j / rows, 1.25));
    for (let q = 0; q < S; q++) {
      const pos: number[] = [], idx: number[] = [];
      for (const r of radius) for (let i = 0; i <= across; i++) {
        const a = ((q + i / across) / S) * Math.PI * 2, x = center[0] + Math.sin(a) * r, z = center[1] + Math.cos(a) * r;
        pos.push(x, field.at(x, z) - (r === RING ? 6 : 0), z);
      }
      for (let j = 0; j < rows; j++) for (let i = 0; i < across; i++) { const a = j * (across + 1) + i, b = a + across + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
      g.setIndex(idx);
      g.computeBoundingSphere();
      out.push(g);
    }
    return out;
  }, [field, center, detail]);
  useEffect(() => () => slices.forEach((g) => g.dispose()), [slices]);
  const material = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ roughness: 1 });
    m.defines = { ...m.defines, RELIEF: 1, MATTE: 1 };
    m.onBeforeCompile = (s) => {
      withAtmosphere(s);
      Object.assign(s.uniforms, uniforms, { tTurf: { value: noise } });
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vFar;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvFar = position.xz;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec2 vFar; uniform sampler2D tTurf;\n${RELIEF_PARS}`)
        .replace("#include <color_fragment>", `#include <color_fragment>
          vec4 fn = texture2D(tTurf, vFar * 0.0031), fm = texture2D(tTurf, vFar.yx * 0.0127);
          diffuseColor.rgb = farLand(vFar, vec3(fn.b * 0.55 + fm.b * 0.45));
          reliefK = 1.0;`)
        .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = normalize((viewMatrix * vec4(reliefN, 0.0)).xyz);");
    };
    return m;
  }, [uniforms, noise]);
  useEffect(() => () => material.dispose(), [material]);
  return <group>{slices.map((g, i) => <mesh key={i} geometry={g} material={material} onUpdate={(m) => (m.raycast = () => {})} />)}</group>;
}
