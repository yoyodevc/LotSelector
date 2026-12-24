import { TIME } from "./atmos";
import { lazy, Suspense, useEffect, useMemo, useRef } from "react";
import { Canvas, events as pointerEvents, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { Project, HouseModel as HM } from "../api";
import { useStore, type Tier } from "../store";
import { Lots, LIFT } from "./Lots";
import { CameraRig } from "./CameraRig";
import { BuiltHouses, HouseLoading, HouseMeshes, SelectedHouse, builtModelFor, effectiveModel, pickBoxOf, planHouse, useHouseAssets } from "./HouseViews";
import { SiteRoads, siteTrees } from "./Terrain";
import { joinRoads } from "./city/streets";
import { makeFrame } from "./city/frame";
import { planCity } from "./city/plan";
import { Land, makeSurface } from "./city/Land";
import { Buildings } from "./city/Buildings";
import { Homes } from "./city/Homes";
import { Sea } from "./city/Sea";
import { Trees } from "./city/Trees";
import { Traffic } from "./city/Traffic";
import { GardenViews, planEntrances, planGardens } from "./city/Gardens";
import { maskTexture } from "./city/landmap";
import { Streets, streetTreeSpots, streetLampSpots } from "./Streets";
import { StreetLamps } from "./Lamps";
import { centroid, makeBuiltMask, polyRadius } from "./geo";
import { makeGround } from "./ground";
import { DaylightRig, ShadowKeeper, daylightAt } from "./Daylight";
import { initialTier, LOW_POWER, makeGovernor, tierSettings } from "./quality";
import { PerfProbe, PROBE } from "./PerfProbe";
import { setNight } from "./glow";
import { OVERLAY } from "./overlay";

const Effects = lazy(() => import("./Effects"));
const TIER_FORCED = typeof location !== "undefined" && /[?&]tier=[012]/.test(location.search);

/** Keeps the renderer the same size as its box. Replaces the fake window resize events the page used to fire. */
function SizeSync() {
  const { gl, setSize, get } = useThree();
  useEffect(() => {
    const box = gl.domElement.parentElement;
    if (!box) return;
    const sync = () => {
      const w = box.clientWidth, h = box.clientHeight, s = get().size;
      if (w > 0 && h > 0 && (w !== s.width || h !== s.height)) setSize(w, h);
    };
    const ro = new ResizeObserver(sync);
    ro.observe(box);
    window.addEventListener("resize", sync);
    window.addEventListener("orientationchange", sync);
    window.visualViewport?.addEventListener("resize", sync);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", sync);
      window.removeEventListener("orientationchange", sync);
      window.visualViewport?.removeEventListener("resize", sync);
    };
  }, [gl, setSize, get]);
  return null;
}

/** Steps the quality tier down when frames are slow, and up when there is clear headroom. */
function Governor() {
  const tick = useMemo(() => makeGovernor((dir) => {
    const s = useStore.getState();
    const next = Math.min(2, Math.max(0, s.tier + dir)) as Tier;
    if (next !== s.tier) s.setTier(next);
  }), []);
  useFrame(() => tick(performance.now()));
  return null;
}

/** Eases the hour toward the one a sky button asked for, so the sun travels and the lights fade in. */
function HourTween() {
  const invalidate = useThree((s) => s.invalidate);
  const goal = useStore((s) => s.hourGoal);
  const reduced = useMemo(() => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches, []);
  useEffect(() => { if (goal != null) invalidate(); }, [goal, invalidate]);
  useFrame((_, dt) => {
    const s = useStore.getState();
    if (s.hourGoal == null) return;
    const d = s.hourGoal - s.hour;
    if (reduced || Math.abs(d) < 0.02) { useStore.setState({ hour: s.hourGoal, hourGoal: null }); invalidate(); return; }
    // about a second and a half whatever the distance, with a soft landing
    const step = Math.sign(d) * Math.max(Math.abs(d) * (1 - Math.pow(0.02, Math.min(dt, 0.05))), 0.01);
    useStore.setState({ hour: s.hour + step });
    invalidate();
  });
  return null;
}

/** Lets time pass in the city: cars, boats, water, clouds and leaves move. Off with reduced motion, on the lightest tier and in test runs. */
function Life({ on }: { on: boolean }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => { if (on) invalidate(); }, [on, invalidate]);
  useFrame((_, dt) => {
    if (!on) return;
    TIME.value += Math.min(dt, 0.1);
    invalidate();
  });
  return null;
}
const REDUCED = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Tells the page when the site has actually been drawn, so the loading screen can lift. */
function ReadySignal({ when }: { when: boolean }) {
  const frames = useRef(0);
  const invalidate = useThree((s) => s.invalidate);
  useFrame(() => {
    if (!when || useStore.getState().sceneReady) return;
    if (++frames.current >= 3) useStore.getState().setSceneReady(true);
    else invalidate();
  });
  useEffect(() => { if (when) invalidate(); }, [when, invalidate]);
  useEffect(() => () => useStore.getState().setSceneReady(false), []);
  return null;
}

function Scene({ project, models }: { project: Project; models: HM[] }) {
  const lots = useMemo(() => project.blocks.flatMap((b) => b.lots).filter((l) => l.polygon?.length >= 3), [project]);
  const selectedId = useStore((s) => s.selectedId);
  const preview = useStore((s) => s.preview);
  const modalModelId = useStore((s) => s.modalModelId);
  const showHouses = useStore((s) => s.layers.houses);
  const hour = useStore((s) => s.hour);
  const tier = useStore((s) => s.tier);
  const ready = useStore((s) => s.sceneReady);
  const q = tierSettings(tier);

  const { overview, bounds } = useMemo(() => {
    const pts = lots.flatMap((l) => l.polygon);
    const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const radius = Math.max(40, Math.hypot(maxX - minX, maxZ - minZ) / 2);
    return { overview: { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, radius }, bounds: { minX, maxX, minZ, maxZ } };
  }, [lots]);
  const r = overview.radius;

  // the project's own roads, carried on to the city streets around the site
  const roads = useMemo(() => joinRoads(project.roads ?? [], makeFrame(bounds)), [project, bounds]);
  const ground = useMemo(() => makeGround(lots, bounds, roads, project.amenities ?? []), [lots, bounds, roads, project]);
  const built = useMemo(() => makeBuiltMask({ ...project, roads }), [project, roads]);
  const city = useMemo(() => planCity(ground, roads, project.amenities ?? [], LOW_POWER), [ground, roads, project]);
  const mask = useMemo(() => maskTexture(ground, city.rect, LOW_POWER ? 256 : 384, city.woods), [ground, city]);
  useEffect(() => () => mask.dispose(), [mask]);
  const surface = useMemo(() => makeSurface(ground, LOW_POWER), [ground]);
  const streetTrees = useMemo(() => streetTreeSpots(roads), [roads]);
  const lamps = useMemo(() => streetLampSpots(roads, streetTrees), [roads, streetTrees]);
  const hasRoads = !!project.roads?.length;
  const grassProps = useMemo(() => ({ ground, built, size: q.grass }), [ground, built, q.grass]);
  const light = useMemo(() => daylightAt(hour), [hour]);
  const invalidate = useThree((st) => st.invalidate);
  const scene = useThree((st) => st.scene);
  useEffect(() => { scene.add(OVERLAY); return () => { scene.remove(OVERLAY); }; }, [scene]);
  useEffect(() => { setNight(light.night); invalidate(); }, [light.night, invalidate]);

  const selected = lots.find((l) => l.id === selectedId) ?? null;
  const focus = useMemo(() => {
    if (!selected) return null;
    const [x, z] = centroid(selected.polygon);
    return { x, y: selected.elevation, z, radius: polyRadius(selected.polygon) };
  }, [selected]);

  // house models: the ones standing on sold and reserved lots are needed for the first frame,
  // the rest are fetched in the background so picking an open lot shows a house at once
  const builtModels = useMemo(() => new Map(lots.filter((l) => l.status !== "available").map((l) => [l.id, builtModelFor(l, models)])), [lots, models]);
  const neededUrls = useMemo(() => [...new Set([...builtModels.values()].map((m) => m?.glbUrl).filter((u): u is string => !!u))], [builtModels]);
  const selectedModel = selected ? effectiveModel(selected, preview, models) : null;
  const modalModel = modalModelId != null ? models.find((m) => m.id === modalModelId) ?? null : null;
  const extraUrls = useMemo(() => {
    const linked = new Set(lots.flatMap((l) => l.modelIds ?? []));
    const all = models.filter((m) => m.glbUrl && linked.has(m.id)).map((m) => m.glbUrl!);
    return all.length <= 6 ? all : [];
  }, [lots, models]);
  const asset = useHouseAssets([...new Set([...neededUrls, ...(ready ? extraUrls : []), selectedModel?.glbUrl, modalModel?.glbUrl].filter((u): u is string => !!u))]);
  const assetsReady = neededUrls.every((u) => asset(u));

  const builtPlans = useMemo(
    () => lots.flatMap((l) => {
      const a = l.id !== selectedId ? asset(builtModels.get(l.id)?.glbUrl) : undefined;
      return a ? [planHouse(l, a)] : [];
    }),
    [lots, builtModels, selectedId, assetsReady], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const selectedAsset = asset(selectedModel?.glbUrl);
  const selectedPlan = useMemo(() => (selected && selectedAsset ? planHouse(selected, selectedAsset) : null), [selected, selectedAsset]);
  // a house already built on the lot is simply there; one the buyer is trying out rises into place
  const animateIn = !!selected && (selected.status === "available" || preview !== "auto");
  const pickBoxes = useMemo(
    () => [...(showHouses ? builtPlans.map((p) => pickBoxOf(p)) : []), ...(selectedPlan ? [pickBoxOf(selectedPlan, LIFT)] : [])],
    [builtPlans, selectedPlan, showHouses],
  );

  // gardens of the lots that already have a house: worked out for all of them, so selecting one rebuilds nothing
  const gardens = useMemo(
    () => planGardens(lots.flatMap((l) => { const a = asset(builtModels.get(l.id)?.glbUrl); return a ? [planHouse(l, a)] : []; }), city.field, surface.at),
    [lots, builtModels, assetsReady, city, surface], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const entrances = useMemo(() => planEntrances(roads, surface.at), [roads, surface]);
  const trees = useMemo(() => ({ near: [...siteTrees(ground, built, streetTrees), ...city.trees.filter((t) => t.near), ...(showHouses ? gardens.trees : [])], far: city.trees.filter((t) => !t.near) }), [ground, built, streetTrees, city, gardens, showHouses]);
  const parked = useMemo(() => [...city.parked, ...(showHouses ? gardens.cars : [])], [city, gardens, showHouses]);

  const modalAsset = asset(modalModel?.glbUrl);
  const showroom = useMemo(
    () => (modalAsset ? { x: overview.x, y: modalAsset.size.y * 0.45, z: overview.z, radius: modalAsset.size.length() / 2 } : null),
    [modalAsset, overview.x, overview.z],
  );

  return (
    <>
      {/* switches the haze in atmos.ts on; its colour and density come from there */}
      <fog attach="fog" args={["#cfdfe9", 100, 9000]} />
      <DaylightRig light={light} center={overview} radius={r} cityRadius={r + 900} sea={ground.sea} shadows={q.shadows} shadowMap={q.shadowMap} farMap={q.farMap} clouds={q.clouds} cloudShade={tier > 0} />

      <group visible={!showroom}>
        <Land ground={ground} plan={city} mask={mask} surface={surface} light={LOW_POWER} />
        <Buildings masses={city.masses} slabs={city.slabs} beacons={city.beacons} />
        <Sea ground={ground} plan={city} mask={mask} mirror={q.mirror} light={LOW_POWER} />
        <Traffic plan={city} parked={parked} roads={roads} heightAt={surface.at} sea={ground.sea} count={q.cars} />
        <Homes spots={city.houses} heightAt={surface.at} />
        <Trees near={trees.near} far={trees.far} light={LOW_POWER} share={q.trees} />
        {hasRoads ? <Streets roads={roads} amenities={project.amenities ?? []} heightAt={ground.heightAt} /> : <SiteRoads blocks={project.blocks} />}
        {hasRoads && <StreetLamps spots={lamps} heightAt={ground.heightAt} night={light.night} />}
        <GardenViews gardens={gardens} entrances={entrances} name={project.name} night={light.night} visible={showHouses} />
        <Lots lots={lots} pickBoxes={pickBoxes} grass={grassProps} />
        <BuiltHouses plans={builtPlans} visible={showHouses} />
        {selectedPlan && <SelectedHouse key={`${selectedPlan.lot.id}-${selectedPlan.asset.url}`} plan={selectedPlan} animate={animateIn} />}
        {selected && selectedModel?.glbUrl && !selectedAsset && <HouseLoading lot={selected} url={selectedModel.glbUrl} />}
      </group>
      {showroom && modalAsset && (
        <group position={[overview.x, 0, overview.z]}>
          <HouseMeshes asset={modalAsset} />
          <mesh rotation-x={-Math.PI / 2} position-y={-0.02} receiveShadow>
            <circleGeometry args={[showroom.radius * 1.5, 64]} />
            <meshStandardMaterial color="#e9e7e0" roughness={1} />
          </mesh>
        </group>
      )}

      <CameraRig focus={focus} overview={overview} bounds={bounds} lots={lots} roads={roads} heightAt={ground.heightAt} showroom={showroom} ready={ready} />
      <ShadowKeeper watch={[builtPlans, selectedPlan, showroom, light, q.shadows, q.shadowMap, showHouses, q.trees, gardens]} />
      <SizeSync />
      {!TIER_FORCED && <Governor />}
      <ReadySignal when={assetsReady} />
      <HourTween />
      <Life on={ready && tier > 0 && !REDUCED && !PROBE && !showroom} />
      {q.effects && <Suspense fallback={null}><Effects night={light.night} /></Suspense>}
      {PROBE && <PerfProbe />}
    </>
  );
}

export function SiteScene({ project, models, onFail }: { project: Project; models: HM[]; onFail?: () => void }) {
  const tier = useStore((s) => s.tier);
  const first = useMemo(() => {
    const t = initialTier();
    useStore.getState().setTier(t);
    return t;
  }, []);
  const lost = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(lost.current), []);

  return (
    <Canvas
      frameloop="demand"
      shadows="soft"
      dpr={tierSettings(tier).dpr}
      resize={{ scroll: false, debounce: 0 }}
      camera={{ fov: 42, near: 2, far: 14000 }}
      gl={{ antialias: first < 2, toneMapping: THREE.CustomToneMapping, toneMappingExposure: 1, powerPreference: "high-performance" }}
      // Pointer position is read from the canvas box at the moment of the event, never from a cached size,
      // so taps land on the right lot straight after a rotation or a browser bar sliding away.
      events={(store) => ({
        ...pointerEvents(store),
        compute: (event, state) => {
          const b = state.gl.domElement.getBoundingClientRect();
          state.pointer.set(((event.clientX - b.left) / b.width) * 2 - 1, -((event.clientY - b.top) / b.height) * 2 + 1);
          state.raycaster.setFromCamera(state.pointer, state.camera);
        },
      })}
      onPointerMissed={() => { if (useStore.getState().modalModelId == null) useStore.getState().select(null); }}
      onCreated={({ gl, invalidate }) => {
        const canvas = gl.domElement;
        // a lost WebGL context (memory pressure, GPU reset) is restored by three; if it does not come back, show the list
        canvas.addEventListener("webglcontextlost", (e) => {
          e.preventDefault();
          useStore.getState().setNotice("The 3D view was interrupted. Restoring it…");
          clearTimeout(lost.current);
          lost.current = setTimeout(() => {
            useStore.getState().setNotice("The 3D view stopped working on this device, so lots are shown as a list. Reload the page to try the map again.");
            useStore.getState().setMode("list");
            onFail?.();
          }, 5000);
        });
        canvas.addEventListener("webglcontextrestored", () => {
          clearTimeout(lost.current);
          useStore.getState().setNotice("");
          gl.shadowMap.needsUpdate = true;
          invalidate();
        });
      }}
    >
      <Scene project={project} models={models} />
    </Canvas>
  );
}
