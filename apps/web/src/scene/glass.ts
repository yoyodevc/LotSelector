import * as THREE from "three";
import { withAtmosphere } from "./atmos";

/**
 * Glass in a house model mirrors the evening or daytime sky, so windows never look like black holes. The sky comes from
 * the shared colours, not from a picture, which also works on phones that draw without reflections.
 */
export function mirrorSky(m: THREE.MeshStandardMaterial) {
  m.onBeforeCompile = (s) => {
    withAtmosphere(s);
    s.fragmentShader = s.fragmentShader.replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
      {
        vec3 gv = normalize(vFogVec), gn = inverseTransformDirection(normal, viewMatrix), gr = reflect(gv, gn);
        float gf = 0.34 + 0.66 * pow(clamp(1.0 - abs(dot(gv, gn)), 0.0, 1.0), 4.0);
        // low down the panes show the garden and the houses across the street instead of sky
        vec3 seen = mix(atmHorizon * vec3(0.30, 0.34, 0.24), mix(atmHorizon, atmZenith, clamp(gr.y * 1.6, 0.0, 1.0)), smoothstep(0.02, 0.22, gr.y + 0.05 * sin(gr.x * 23.0 + gr.z * 17.0)));
        totalEmissiveRadiance += seen * gf * (1.0 - 0.75 * atmMood.y);
      }`);
  };
  m.needsUpdate = true;
}
