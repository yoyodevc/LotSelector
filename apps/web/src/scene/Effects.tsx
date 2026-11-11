// Post processing for the highest quality tier only: contact shadows (ambient occlusion) and SMAA.
// Loaded on demand, so phones never download it.
import { EffectComposer, N8AO, SMAA, ToneMapping } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";

export default function Effects() {
  return (
    <EffectComposer multisampling={0}>
      <N8AO aoRadius={3} distanceFalloff={1.2} intensity={2} quality="medium" halfRes />
      <SMAA />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
    </EffectComposer>
  );
}
