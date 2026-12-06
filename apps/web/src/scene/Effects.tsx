// Post processing for the highest quality tier only: contact shadows (ambient occlusion), a soft bloom so lamps,
// lit windows and glowing lot edges bleed light at night, and SMAA. Loaded on demand, so phones never download it.
import { Bloom, EffectComposer, N8AO, SMAA, ToneMapping } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import { useFrame } from "@react-three/fiber";
import { OVERLAY } from "./overlay";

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

export default function Effects({ night }: { night: number }) {
  return (
    <>
    <OverlayPass />
    <EffectComposer multisampling={0}>
      <N8AO aoRadius={3} distanceFalloff={1.2} intensity={2} quality="medium" halfRes />
      <Bloom mipmapBlur luminanceThreshold={0.82} luminanceSmoothing={0.2} intensity={0.35 + 0.9 * night} radius={0.7} />
      <SMAA />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
    </EffectComposer>
    </>
  );
}
