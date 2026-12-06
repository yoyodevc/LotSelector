import { useMemo } from "react";
import { Canvas } from "@react-three/fiber";
import { Environment, Lightformer } from "@react-three/drei";
import * as THREE from "three";
import type { Project, HouseModel as HM } from "../api";
import { useStore } from "../store";
import { LotMesh, centroid, THICKNESS } from "./LotMesh";
import { CameraRig } from "./CameraRig";
import { HouseModel } from "./HouseModel";
import { Terrain, SiteRoads } from "./Terrain";
import { Streets, streetTreeSpots, streetLampSpots } from "./Streets";
import { StreetLamps } from "./Lamps";
import { makeBuiltMask } from "./geo";
import { SkySystem } from "./SkySystem";
import { EffectComposer, N8AO, SMAA, ToneMapping } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import { HIGH_QUALITY, LOW_POWER } from "./quality";

// fog starts as the daytime horizon; SkySystem retints it with the time of day
const HORIZON = "#dde6ea";

export function SiteScene({ project, models, onFail }: { project: Project; models: HM[]; onFail?: () => void }) {
  const lots = useMemo(() => project.blocks.flatMap((b) => b.lots), [project]);
  const selectedId = useStore((s) => s.selectedId);
  const previewModelId = useStore((s) => s.previewModelId);

  const { overview, bounds } = useMemo(() => {
    const pts = lots.flatMap((l) => l.polygon);
    const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const radius = Math.max(40, Math.hypot(maxX - minX, maxZ - minZ) / 2);
    return { overview: { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, radius }, bounds: { minX, maxX, minZ, maxZ } };
  }, [lots]);

  const selected = lots.find((l) => l.id === selectedId) ?? null;
  const focus = useMemo(() => {
    if (!selected) return null;
    const [x, z] = centroid(selected.polygon);
    const xs = selected.polygon.map((p) => p[0]), zs = selected.polygon.map((p) => p[1]);
    const radius = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) / 2;
    return { x, y: selected.elevation, z, radius };
  }, [selected]);

  const built = useMemo(() => makeBuiltMask(project), [project]);
  const streetTrees = useMemo(() => streetTreeSpots(project.roads ?? []), [project]);
  const lamps = useMemo(() => streetLampSpots(project.roads ?? [], streetTrees), [project, streetTrees]);
  const hasRoads = !!project.roads?.length;
  // the neighbourhood is built from the same house models buyers can choose
  const houseUrls = useMemo(() => models.map((m) => m.glbUrl).filter((u): u is string => !!u).slice(0, 3), [models]);

  // houses face the road: the first edge of a lot is its frontage
  const facing = useMemo(() => {
    if (!selected) return 0;
    const [a, b] = selected.polygon;
    const [cx, cz] = centroid(selected.polygon);
    return Math.atan2((a[0] + b[0]) / 2 - cx, (a[1] + b[1]) / 2 - cz);
  }, [selected]);

  const model = models.find((m) => m.id === previewModelId);
  const r = overview.radius;

  return (
    <Canvas
      shadows="soft"
      dpr={LOW_POWER ? [1, 1.5] : [1, 2]}
      resize={{ scroll: false, debounce: 0 }}
      camera={{ fov: 40, near: 3, far: 5000 }}
      gl={{ antialias: true, powerPreference: "high-performance", toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05 }}
      onCreated={({ gl }) => {
        // If the GPU drops the context (common on Android when memory runs short) and it does not come back,
        // tell the page so it can fall back to the list instead of showing an empty map.
        const canvas = gl.domElement;
        let timer: ReturnType<typeof setTimeout> | undefined;
        canvas.addEventListener("webglcontextlost", (e) => {
          e.preventDefault();
          console.warn("[LotSelector] WebGL context lost");
          timer = setTimeout(() => onFail?.(), 3000);
        });
        canvas.addEventListener("webglcontextrestored", () => clearTimeout(timer));
      }}
      onPointerMissed={() => useStore.getState().select(null)}
    >
      <fog attach="fog" args={[HORIZON, r * 4.5, r * 11]} />
      <SkySystem center={overview} radius={r} />
      {/* image-based light built locally from soft panels; no HDR file is downloaded */}
      <Environment resolution={128} frames={1}>
        <Lightformer intensity={1.4} color="#ffffff" position={[0, 6, -8]} scale={[18, 6, 1]} />
        <Lightformer intensity={0.7} color="#e8f0ff" position={[-9, 3, 4]} rotation-y={Math.PI / 2} scale={[14, 5, 1]} />
        <Lightformer intensity={0.5} color="#fff1dc" position={[9, 2, 4]} rotation-y={-Math.PI / 2} scale={[14, 4, 1]} />
        <Lightformer intensity={0.35} color="#9fb08a" position={[0, -6, 0]} rotation-x={Math.PI / 2} scale={[30, 30, 1]} />
      </Environment>

      <Terrain bounds={bounds} built={built} streetTrees={streetTrees} houseUrls={houseUrls} />
      {hasRoads ? <Streets roads={project.roads!} amenities={project.amenities ?? []} /> : <SiteRoads blocks={project.blocks} />}
      {hasRoads && <StreetLamps spots={lamps} />}
      {lots.map((l) => (
        <LotMesh key={l.id} lot={l} />
      ))}
      {selected && model?.glbUrl && (
        <HouseModel
          key={`${selected.id}-${model.id}`}
          url={model.glbUrl}
          position={[focus!.x, selected.elevation + THICKNESS + 0.6, focus!.z]}
          rotationY={facing}
          maxSize={focus!.radius * 1.2}
        />
      )}
      <CameraRig focus={focus} overview={overview} />
      {HIGH_QUALITY && (
        <EffectComposer multisampling={0}>
          <N8AO aoRadius={3} distanceFalloff={1.2} intensity={2.2} quality="medium" halfRes />
          <SMAA />
          <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        </EffectComposer>
      )}
    </Canvas>
  );
}
