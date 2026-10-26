import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import { addWind, broadleafGeometry, palmGeometry, shrubGeometry } from "./trees";

export type TreeKind = "broad" | "palm" | "shrub";
export interface TreeSpot { x: number; y: number; z: number; s: number; rot: number; tint: number; kind: TreeKind }

/** One instanced draw for a geometry, filled from a list of spots. */
function Instances({ geometry, material, spots, castShadow = true }: { geometry: THREE.BufferGeometry; material: THREE.Material; spots: TreeSpot[]; castShadow?: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null!);
  useLayoutEffect(() => {
    const o = new THREE.Object3D(), c = new THREE.Color();
    spots.forEach((sp, i) => {
      o.position.set(sp.x, sp.y, sp.z);
      o.rotation.set(0, sp.rot, 0);
      o.scale.set(sp.s, sp.s * (0.92 + sp.tint * 0.16), sp.s);
      o.updateMatrix();
      ref.current.setMatrixAt(i, o.matrix);
      // small per-tree shift in hue and brightness on top of the vertex colours
      c.setHSL(0.25 + (sp.tint - 0.5) * 0.05, 0.25, 0.88 + sp.tint * 0.2);
      ref.current.setColorAt(i, c);
    });
    ref.current.instanceMatrix.needsUpdate = true;
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
    ref.current.computeBoundingSphere();
  }, [spots]);
  if (!spots.length) return null;
  return <instancedMesh key={spots.length} ref={ref} args={[geometry, material, spots.length]} castShadow={castShadow} receiveShadow />;
}

/** Every tree and shrub in the scene: three broadleaf variants, two palm variants, shrubs. Canopies sway in the wind. */
export function Forest({ spots, visible }: { spots: TreeSpot[]; visible: boolean }) {
  const uTime = useRef({ value: 0 });
  useFrame((_, dt) => { uTime.current.value += dt; });

  const assets = useMemo(() => {
    const leafy = addWind(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }), uTime.current, 0.035, 3.5);
    const frond = addWind(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }), uTime.current, 0.05, 8);
    const trunk = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
    const bush = addWind(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), uTime.current, 0.02, 0.3);
    const palms = [palmGeometry(3), palmGeometry(8)];
    return {
      broad: [broadleafGeometry(1), broadleafGeometry(4), broadleafGeometry(9)],
      palmTrunk: palms.map((p) => p.trunk), palmFronds: palms.map((p) => p.fronds),
      shrub: [shrubGeometry(5), shrubGeometry(11)],
      leafy, frond, trunk, bush,
    };
  }, []);

  // split the spots by kind and variant (stable: variant from position)
  const groups = useMemo(() => {
    const v = (sp: TreeSpot, n: number) => Math.abs(Math.floor(sp.x * 7.31 + sp.z * 3.17)) % n;
    const pick = (kind: TreeKind, n: number) => Array.from({ length: n }, (_, i) => spots.filter((sp) => sp.kind === kind && v(sp, n) === i));
    return { broad: pick("broad", 3), palm: pick("palm", 2), shrub: pick("shrub", 2) };
  }, [spots]);

  return (
    <group visible={visible}>
      {groups.broad.map((g, i) => <Instances key={`b${i}`} geometry={assets.broad[i]} material={assets.leafy} spots={g} />)}
      {groups.palm.map((g, i) => (
        <group key={`p${i}`}>
          <Instances geometry={assets.palmTrunk[i]} material={assets.trunk} spots={g} />
          <Instances geometry={assets.palmFronds[i]} material={assets.frond} spots={g} />
        </group>
      ))}
      {groups.shrub.map((g, i) => <Instances key={`s${i}`} geometry={assets.shrub[i]} material={assets.bush} spots={g} castShadow={false} />)}
    </group>
  );
}

export interface HouseSpot { x: number; y: number; z: number; rot: number; model: number }

/**
 * Neighbouring houses drawn from the same house models buyers can choose, instanced per mesh part,
 * so a whole street costs a handful of draw calls.
 */
export function NeighbourHouses({ urls, spots, visible }: { urls: string[]; spots: HouseSpot[]; visible: boolean }) {
  const gltfs = useGLTF(urls) as unknown as { scene: THREE.Object3D }[];
  const parts = useMemo(() => {
    const out: { geometry: THREE.BufferGeometry; material: THREE.Material; matrices: THREE.Matrix4[] }[] = [];
    gltfs.forEach((g, mi) => {
      const mine = spots.filter((s) => s.model % gltfs.length === mi);
      if (!mine.length) return;
      g.scene.updateMatrixWorld(true);
      // centre each model on its footprint like the lot preview does
      const box = new THREE.Box3().setFromObject(g.scene), c = box.getCenter(new THREE.Vector3());
      const recentre = new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z);
      g.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const local = recentre.clone().multiply(m.matrixWorld);
        const matrices = mine.map((s) => new THREE.Matrix4().compose(new THREE.Vector3(s.x, s.y, s.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.rot), new THREE.Vector3(1, 1, 1)).multiply(local));
        out.push({ geometry: m.geometry, material: m.material as THREE.Material, matrices });
      });
    });
    return out;
  }, [gltfs, spots]);

  return (
    <group visible={visible}>
      {parts.map((p, i) => <HousePart key={i} {...p} />)}
    </group>
  );
}

function HousePart({ geometry, material, matrices }: { geometry: THREE.BufferGeometry; material: THREE.Material; matrices: THREE.Matrix4[] }) {
  const ref = useRef<THREE.InstancedMesh>(null!);
  useLayoutEffect(() => {
    matrices.forEach((m, i) => ref.current.setMatrixAt(i, m));
    ref.current.instanceMatrix.needsUpdate = true;
    ref.current.computeBoundingSphere();
  }, [matrices]);
  return <instancedMesh ref={ref} args={[geometry, material, matrices.length]} castShadow receiveShadow />;
}
