// Post processing for the highest quality tier only: contact shadows (ambient occlusion), a soft bloom so the sun,
// lamps, lit windows and glowing lot edges bleed light, and SMAA. Loaded on demand, so phones never download it.
import { useMemo } from "react";
import { Bloom, EffectComposer, N8AO, SMAA } from "@react-three/postprocessing";
import { Effect } from "postprocessing";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { OVERLAY } from "./overlay";
import { TONE_GLSL } from "./atmos";

/** Lot numbers skip ambient occlusion, SMAA and tone mapping: hidden from the composer, drawn on top after it. */
function OverlayPass() {
  useFrame(() => { OVERLAY.visible = false; }, 0.5);
  useFrame(({ gl, camera }) => {
    OVERLAY.visible = true;
    const auto = gl.autoClear;
    gl.autoClear = false;
    gl.setRenderTarget(null);
    gl.render(OVERLAY, camera);
    gl.autoClear = auto;
  }, 2);
  return null;
}

/** The site's tone curve and a gentle darkening toward the corners, like a real lens. */
class SiteTone extends Effect {
  constructor() {
    super("SiteTone", `${TONE_GLSL}
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec2 q = uv - 0.5; float v = 1.0 - dot(q, q) * 0.34;
        outputColor = vec4(siteTone(inputColor.rgb * v), inputColor.a);
      }`, { uniforms: new Map() });
  }
}

export default function Effects({ night }: { night: number }) {
  const tone = useMemo(() => new SiteTone(), []);
  return (
    <>
      <OverlayPass />
      <EffectComposer multisampling={0} frameBufferType={THREE.HalfFloatType}>
        <N8AO aoRadius={3.2} distanceFalloff={1} intensity={2.4} quality="medium" halfRes />
        <Bloom mipmapBlur luminanceThreshold={1.1} luminanceSmoothing={0.35} intensity={0.32 + 0.5 * night} radius={0.72} />
        <primitive object={tone} />
        <SMAA />
      </EffectComposer>
    </>
  );
}
