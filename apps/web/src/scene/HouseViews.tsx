// Houses in the scene: one instanced draw per model part for every sold and reserved lot,
// plus the house on the selected lot, which can be swapped from the drawer and eases in.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import type { HouseModel, Lot } from "../api";
import { useStore, type Preview } from "../store";
import { houseIfLoaded, loadHouse, placeOnLot, type HouseAsset, type Placement } from "./houses";
import { centroid } from "./geo";
import { LIFT, THICKNESS, type PickBox } from "./Lots";

const withFile = (models: HouseModel[]) => models.filter((m) => !!m.glbUrl);

/** The house that stands on a sold or reserved lot: one of its linked models, always the same one for the same lot. */
export function builtModelFor(lot: { id: number; modelIds?: number[] }, models: HouseModel[]): HouseModel | null {
  const usable = withFile(models);
  if (!usable.length) return null;
  const linked = usable.filter((m) => lot.modelIds?.includes(m.id));
  const pool = linked.length ? linked : usable;
  return pool[lot.id % pool.length];
}

/** The house shown when a lot is first selected: what is built there, or for an open lot the first linked model that fits. */
export function defaultModelFor(lot: { id: number; status: string; polygon: number[][]; modelIds?: number[] }, models: HouseModel[]): HouseModel | null {
  if (lot.status !== "available") return builtModelFor(lot, models);
  const linked = withFile(models).filter((m) => lot.modelIds?.includes(m.id));
  if (!linked.length) return null;
  const fitting = linked.find((m) => {
    const a = houseIfLoaded(m.glbUrl);
    return a && placeOnLot(lot.polygon, a.size.x, a.size.z).fits;
  });
  return fitting ?? linked[0];
}

export function effectiveModel(lot: Parameters<typeof defaultModelFor>[0], preview: Preview, models: HouseModel[]): HouseModel | null {
  if (preview === "none") return null;
  if (preview === "auto") return defaultModelFor(lot, models);
  return models.find((m) => m.id === preview && m.glbUrl) ?? null;
}

/** Starts loading the given model files and re-renders as each one finishes. */
export function useHouseAssets(urls: string[]) {
  const [, bump] = useState(0);
  const key = urls.join("|");
  useEffect(() => {
    let live = true;
    for (const u of urls) if (!houseIfLoaded(u)) loadHouse(u).then(() => live && bump((n) => n + 1));
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return (url: string | null | undefined) => houseIfLoaded(url);
}

export interface HousePlan { lot: Lot; asset: HouseAsset; place: Placement }

export const planHouse = (lot: Lot, asset: HouseAsset): HousePlan => ({ lot, asset, place: placeOnLot(lot.polygon, asset.size.x, asset.size.z) });

export const pickBoxOf = (p: HousePlan, lift = 0): PickBox => ({
  lotId: p.lot.id, x: p.place.x, y: p.lot.elevation + THICKNESS + lift, z: p.place.z,
  w: p.asset.size.x * p.place.scale, h: p.asset.size.y * p.place.scale, d: p.asset.size.z * p.place.scale, rot: p.place.rot,
});

function PartInstances({ geometry, material, matrices }: { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[]; matrices: THREE.Matrix4[] }) {
  const ref = useRef<THREE.InstancedMesh>(null!);
  useLayoutEffect(() => {
    matrices.forEach((m, i) => ref.current.setMatrixAt(i, m));
    ref.current.instanceMatrix.needsUpdate = true;
    ref.current.computeBoundingSphere();
  }, [matrices]);
  return <instancedMesh key={matrices.length} ref={ref} args={[geometry, material as THREE.Material, matrices.length]} castShadow receiveShadow />;
}

/** Houses on sold and reserved lots. */
export function BuiltHouses({ plans, visible }: { plans: HousePlan[]; visible: boolean }) {
  const groups = useMemo(() => {
    const by = new Map<HouseAsset, THREE.Matrix4[]>();
    const up = new THREE.Vector3(0, 1, 0);
    for (const p of plans) {
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(p.place.x, p.lot.elevation + THICKNESS, p.place.z),
        new THREE.Quaternion().setFromAxisAngle(up, p.place.rot),
        new THREE.Vector3(p.place.scale, p.place.scale, p.place.scale),
      );
      if (!by.has(p.asset)) by.set(p.asset, []);
      by.get(p.asset)!.push(m);
    }
    return [...by.entries()];
  }, [plans]);
  return (
    <group visible={visible}>
      {groups.map(([asset, matrices]) => asset.parts.map((part, i) => <PartInstances key={`${asset.url}-${i}`} geometry={part.geometry} material={part.material} matrices={matrices} />))}
    </group>
  );
}

/** One house drawn directly (not instanced). */
export function HouseMeshes({ asset }: { asset: HouseAsset }) {
  return <>{asset.parts.map((p, i) => <mesh key={i} geometry={p.geometry} material={p.material} castShadow receiveShadow />)}</>;
}

/** The house on the selected lot. Rises into place when it is new to the lot, unless motion is reduced. */
export function SelectedHouse({ plan, animate }: { plan: HousePlan; animate: boolean }) {
  const group = useRef<THREE.Group>(null!);
  const t = useRef(1);
  const { invalidate, gl } = useThree();
  const reduced = useMemo(() => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches, []);
  useLayoutEffect(() => {
    t.current = animate && !reduced ? 0 : 1;
    apply();
    invalidate();
  }, [plan, animate]); // eslint-disable-line react-hooks/exhaustive-deps
  const apply = () => {
    const e = 1 - Math.pow(1 - t.current, 3);
    const s = plan.place.scale;
    group.current.scale.set(s * (0.9 + 0.1 * e), s * Math.max(0.02, e), s * (0.9 + 0.1 * e));
  };
  useFrame((_, dt) => {
    if (t.current >= 1) return;
    t.current = Math.min(1, t.current + Math.min(dt, 0.05) / 0.45);
    apply();
    gl.shadowMap.needsUpdate = true;
    invalidate();
  });
  return (
    <group ref={group} position={[plan.place.x, plan.lot.elevation + THICKNESS + LIFT, plan.place.z]} rotation-y={plan.place.rot}>
      <HouseMeshes asset={plan.asset} />
    </group>
  );
}

/** Small progress tag over a lot while its house model downloads. */
export function HouseLoading({ lot, url }: { lot: Lot; url: string }) {
  const load = useStore((s) => s.modelLoads[url]);
  const [x, z] = centroid(lot.polygon);
  const pct = load && load.total ? Math.round((load.loaded / load.total) * 100) : null;
  return (
    <Html position={[x, lot.elevation + THICKNESS + 4, z]} center zIndexRange={[3, 0]} style={{ pointerEvents: "none" }}>
      <div className="tooltip" role="status"><span>Loading house{pct != null ? ` ${pct}%` : "…"}</span></div>
    </Html>
  );
}
