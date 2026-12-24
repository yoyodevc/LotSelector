import { setShading, TIME } from "./atmos";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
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
import { Land, makeSurface, makeTurfTexture } from "./city/Land";
import { Mountains } from "./city/Mountains";
import { loadRelief, makeFarField, reliefUniforms, type Relief } from "./city/relief";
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
import { firstGuess, firstSharp, makeGovernor, opening, rememberDetail, sharpFor, tierSettings, timeFrame, type Detail } from "./quality";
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

/** Set by whatever keeps the scene moving: how long it waits on purpose between two pictures, or null when nothing moves. */
const PACE = { wait: null as number | null };
/** How much smaller than normal the picture is drawn while it moves, when even the lowest tier is too slow. */
const SCALES = [1, 0.82, 0.66, 0.55];

/** The sharpness in use: measured, or the careful first guess. */
const sharpNow = (detail: Detail) => useStore.getState().sharp || firstSharp(detail);

/**
 * Keeps the map fluid. When frames come slowly it first times a real one, because the screen itself may be running at
 * half speed to save power. A phone that is truly too slow gives up extra sharpness, then steps down a quality tier, and
 * when there is no tier left draws a smaller picture while things move and one full, sharp one as soon as they stop.
 */
function Governor({ detail }: { detail: Detail }) {
  const { gl, setDpr, invalidate } = useThree();
  const step = useRef(0), sharp = useRef(true), rest = useRef<ReturnType<typeof setTimeout>>(), last = useRef(0), timing = useRef<(() => void) | null>(null);
  const full = () => tierSettings(useStore.getState().tier, detail, sharpNow(detail)).dpr;
  const gov = useMemo(() => makeGovernor((dir) => {
    const s = useStore.getState();
    if (dir > 0) { if (s.tier < detail) s.setTier((s.tier + 1) as Tier); return; }
    if (timing.current) return;
    timing.current = timeFrame(gl, (ms) => {
      timing.current = null;
      const now = useStore.getState(), cap = sharpNow(detail), base = firstSharp(detail);
      if (ms < 17) return gov.calm();
      if (cap > base + 0.05) { gov.stepped(); useStore.setState({ sharp: Math.max(base, Math.min(cap * 0.85, sharpFor(cap, ms))) }); return; }
      if (ms < 24) return gov.calm(); // thirty steady pictures a second
      gov.stepped();
      if (now.tier > 0) return now.setTier((now.tier - 1) as Tier);
      step.current = Math.min(SCALES.length - 1, step.current + 1);
      // still slow with everything switched off: next time, build the small city from the start
      if (step.current > 1 && detail > 0) rememberDetail(0);
    });
  }, () => PACE.wait != null), [detail, gl]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => timing.current?.(), []);
  useEffect(() => () => clearTimeout(rest.current), []);
  useFrame(() => {
    const now = performance.now(), gap = now - last.current;
    last.current = now;
    gov.tick(now - (PACE.wait ?? 0));
    if (!step.current) return;
    if (sharp.current && gap < 260) { sharp.current = false; setDpr(full() * SCALES[step.current]); }
    clearTimeout(rest.current);
    if (!sharp.current) rest.current = setTimeout(() => { sharp.current = true; last.current = 0; setDpr(full()); invalidate(); }, 420);
  });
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

/** After this long without a touch the city holds still, to spare the battery. */
const REST_AFTER = matchMedia("(pointer: coarse)").matches ? 40e3 : 240e3;

/** Lets time pass in the city: cars, boats, water, clouds and leaves move. Off with reduced motion, on the lightest tier and in test runs. */
function Life({ fps }: { fps: number }) {
  const invalidate = useThree((s) => s.invalidate);
  const touched = useRef(0), timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    if (!fps) return;
    const wake = () => { const asleep = PACE.wait == null; touched.current = performance.now(); if (asleep) { PACE.wait = 0; invalidate(); } };
    const names = ["pointerdown", "pointermove", "wheel", "keydown", "touchstart"];
    wake();
    names.forEach((n) => window.addEventListener(n, wake, { passive: true }));
    return () => { PACE.wait = null; clearTimeout(timer.current); names.forEach((n) => window.removeEventListener(n, wake)); };
  }, [fps, invalidate]);
  useFrame((_, dt) => {
    if (!fps || PACE.wait == null) return;
    TIME.value += Math.min(dt, 0.1);
    clearTimeout(timer.current);
    if (performance.now() - touched.current > REST_AFTER) { PACE.wait = null; return; }
    // the camera asks for its own frames; this only keeps the traffic going in between
    PACE.wait = fps >= 60 ? 0 : 1000 / fps - 17;
    if (PACE.wait) timer.current = setTimeout(invalidate, PACE.wait); else invalidate();
  });
  return null;
}
const REDUCED = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Tells the page when the site has actually been drawn, so the loading screen can lift. Behind that screen the device
 * draws a few timed frames: if they crawl, the small city is built instead; if they fly, the picture is made sharper.
 */
function ReadySignal({ when, detail }: { when: boolean; detail: Detail }) {
  const frames = useRef(0), timing = useRef<(() => void) | null>(null), settled = useRef(TIER_FORCED);
  const { invalidate, gl } = useThree();
  useFrame(() => {
    const s = useStore.getState();
    if (!when || s.sceneReady) return;
    const n = ++frames.current;
    if (!settled.current && n === 2) timing.current = timeFrame(gl, (ms) => {
      timing.current = null; settled.current = true; frames.current = 0;
      if (detail > 0 && ms > 110) { rememberDetail(0); s.setTier(0); s.setDetail(0); return; }
      if (detail < 2) useStore.setState({ sharp: Math.max(firstSharp(detail), sharpFor(firstSharp(detail), ms)) });
      invalidate();
    });
    if (!settled.current || n < 3) return invalidate();
    s.setSceneReady(true);
    setTimeout(opening.done, 4000);
  });
  useEffect(() => () => timing.current?.(), []);
  useEffect(() => { if (when) invalidate(); }, [when, invalidate]);
  useEffect(() => () => useStore.getState().setSceneReady(false), []);
  return null;
}

function Scene({ project, models, detail, relief }: { project: Project; models: HM[]; detail: Detail; relief: Relief | null }) {
  const lots = useMemo(() => project.blocks.flatMap((b) => b.lots).filter((l) => l.polygon?.length >= 3), [project]);
  const selectedId = useStore((s) => s.selectedId);
  const preview = useStore((s) => s.preview);
  const modalModelId = useStore((s) => s.modalModelId);
  const showHouses = useStore((s) => s.layers.houses);
  const hour = useStore((s) => s.hour);
  const tier = useStore((s) => s.tier);
  const ready = useStore((s) => s.sceneReady);
  const q = tierSettings(tier, detail);

  const redraw = useRef(() => {});
  redraw.current = useThree((st) => st.invalidate);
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
  const ground = useMemo(() => makeGround(lots, bounds, roads, project.amenities ?? [], relief), [lots, bounds, roads, project, relief]);
  const built = useMemo(() => makeBuiltMask({ ...project, roads }), [project, roads]);
  const city = useMemo(() => planCity(ground, roads, project.amenities ?? [], detail), [ground, roads, project, detail]);
  const mask = useMemo(() => maskTexture(ground, city.rect, detail < 2 ? 256 : 384, city.woods), [ground, city, detail]);
  useEffect(() => () => mask.dispose(), [mask]);
  const surface = useMemo(() => makeSurface(ground, detail), [ground, detail]);
  const turf = useMemo(() => makeTurfTexture(detail < 2 ? 256 : 512), [detail]);
  useEffect(() => () => turf.dispose(), [turf]);
  const far = useMemo(() => {
    const field = makeFarField(ground, [160, 224, 448][detail]);
    return { field, center: [ground.cx, ground.cz] as [number, number], ...reliefUniforms(field, ground.frame, detail < 2, () => redraw.current()) };
  }, [ground, detail]);
  useEffect(() => () => far.dispose(), [far]);
  const streetTrees = useMemo(() => streetTreeSpots(roads), [roads]);
  const lamps = useMemo(() => streetLampSpots(roads, streetTrees), [roads, streetTrees]);
  const hasRoads = !!project.roads?.length;
  const grassProps = useMemo(() => ({ ground, built, size: q.grass }), [ground, built, q.grass]);
  const light = useMemo(() => daylightAt(hour), [hour]);
  const invalidate = useThree((st) => st.invalidate);
  const scene = useThree((st) => st.scene);
  useEffect(() => { scene.add(OVERLAY); return () => { scene.remove(OVERLAY); }; }, [scene]);
  useEffect(() => { setNight(light.night); invalidate(); }, [light.night, invalidate]);
  useEffect(() => { far.field.light(light.dir); invalidate(); }, [far, light, invalidate]);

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
  // models close to the lots, one picture each further out
  const trees = useMemo(() => {
    const all = [...siteTrees(ground, built, streetTrees, detail), ...city.trees, ...(showHouses ? gardens.trees : [])];
    return { near: all.filter((t) => t.near), far: all.filter((t) => !t.near) };
  }, [ground, built, streetTrees, city, gardens, showHouses, detail]);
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
      <DaylightRig light={light} center={overview} radius={r} cityRadius={r + 900} sea={ground.sea} shadows={q.shadows} shadowMap={q.shadowMap} farMap={q.farMap} clouds={q.clouds} cloudShade={tier > 0} lite={detail === 0} />

      <group visible={!showroom}>
        <Land ground={ground} plan={city} mask={mask} surface={surface} turf={turf} relief={far.uniforms} />
        <Mountains field={far.field} center={far.center} uniforms={far.uniforms} noise={turf} detail={detail} />
        <Buildings masses={city.masses} slabs={city.slabs} beacons={city.beacons} />
        <Sea ground={ground} plan={city} mask={mask} mirror={q.mirror} light={detail < 2} />
        <Traffic plan={city} parked={parked} roads={roads} heightAt={surface.at} sea={ground.sea} count={q.cars} />
        <Homes spots={city.houses} heightAt={surface.at} />
        <Trees near={trees.near} far={trees.far} light={detail < 2} share={q.trees} />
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
      {!TIER_FORCED && <Governor detail={detail} />}
      <ReadySignal when={assetsReady} detail={detail} />
      <HourTween />
      <Life fps={ready && !REDUCED && !PROBE && !showroom ? q.life : 0} />
      {q.effects && <Suspense fallback={null}><Effects night={light.night} /></Suspense>}
      {PROBE && <PerfProbe />}
    </>
  );
}

/** The map. When a device turns out to be too weak for it, the whole scene is made again in its small version. */
export function SiteScene(props: { project: Project; models: HM[]; onFail?: () => void }) {
  useMemo(() => { const g = firstGuess(); useStore.setState({ detail: g.detail, tier: g.tier }); }, []);
  const detail = useStore((s) => s.detail);
  return <Stage key={detail} {...props} detail={detail} />;
}

function Stage({ project, models, onFail, detail }: { project: Project; models: HM[]; onFail?: () => void; detail: Detail }) {
  const tier = useStore((s) => s.tier), sharp = useStore((s) => s.sharp) || firstSharp(detail);
  const first = useMemo(() => { setShading(detail); opening.start(); return tier; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [relief, setRelief] = useState<Relief | null>();
  useEffect(() => { let on = true; loadRelief().then((r) => on && setRelief(() => r)); return () => { on = false; }; }, []);
  const lost = useRef<ReturnType<typeof setTimeout>>(), gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; clearTimeout(lost.current); opening.done(); }; }, []);

  return (
    <Canvas
      frameloop="demand"
      shadows="soft"
      dpr={tierSettings(tier, detail, sharp).dpr}
      resize={{ scroll: false, debounce: 0 }}
      camera={{ fov: 42, near: 2, far: 14000 }}
      gl={{ antialias: first < 2 && (detail > 0 || (window.devicePixelRatio || 1) < 2), toneMapping: THREE.CustomToneMapping, toneMappingExposure: 1, powerPreference: "high-performance" }}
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
        // A lost WebGL context (memory pressure, GPU reset) is restored by three. If that does not happen the device
        // could not carry the scene: build the small one, and if that was already the small one, show the list.
        canvas.addEventListener("webglcontextlost", (e) => {
          e.preventDefault();
          if (gone.current) return; // the canvas of a scene that was put away
          useStore.getState().setNotice("The 3D view was interrupted. Restoring it…");
          rememberDetail(0);
          clearTimeout(lost.current);
          lost.current = setTimeout(() => {
            const s = useStore.getState();
            if (detail > 0) { s.setNotice(""); s.setTier(0); s.setDetail(0); return; }
            s.setNotice("The 3D view stopped working on this device, so lots are shown as a list. Reload the page to try the map again.");
            s.setMode("list");
            onFail?.();
          }, detail > 0 ? 1500 : 5000);
        });
        canvas.addEventListener("webglcontextrestored", () => {
          clearTimeout(lost.current);
          useStore.getState().setNotice("");
          gl.shadowMap.needsUpdate = true;
          invalidate();
        });
      }}
    >
      {relief !== undefined && <Scene project={project} models={models} detail={detail} relief={relief} />}
    </Canvas>
  );
}
