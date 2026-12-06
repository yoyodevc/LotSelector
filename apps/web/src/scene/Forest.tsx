import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { broadleafGeometry, palmGeometry, shrubGeometry } from "./trees";

export type TreeKind = "broad" | "palm" | "shrub";
export interface TreeSpot { x: number; y: number; z: number; s: number; rot: number; tint: number; kind: TreeKind }

/** One instanced draw for a geometry, filled from a list of spots. */
function Instances({ geometry, material, spots, castShadow = true }: { geometry: THREE.BufferGeometry; material: THREE.Material; spots: TreeSpot[]; castShadow?: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null!);
  useLayoutEffect(() => {
    if (!ref.current) return; // no trees of this kind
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

/** Every tree and shrub in the scene: three broadleaf variants, two palm variants, shrubs. Still, so the map only redraws when something changes. */
export function Forest({ spots, visible, shadows = true }: { spots: TreeSpot[]; visible: boolean; shadows?: boolean }) {
  const assets = useMemo(() => {
    const leafy = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
    const frond = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
    const trunk = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
    const bush = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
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
      {groups.broad.map((g, i) => <Instances key={`b${i}`} geometry={assets.broad[i]} material={assets.leafy} spots={g} castShadow={shadows} />)}
      {groups.palm.map((g, i) => (
        <group key={`p${i}`}>
          <Instances geometry={assets.palmTrunk[i]} material={assets.trunk} spots={g} castShadow={shadows} />
          <Instances geometry={assets.palmFronds[i]} material={assets.frond} spots={g} castShadow={shadows} />
        </group>
      ))}
      {groups.shrub.map((g, i) => <Instances key={`s${i}`} geometry={assets.shrub[i]} material={assets.bush} spots={g} castShadow={false} />)}
    </group>
  );
}

