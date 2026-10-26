import { Suspense, useEffect, useMemo } from "react";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";

/** Clones a GLB, centers it on x/z, sits it on y=0 and scales it down to fit maxSize (meters) if needed. */
function Model({ url, maxSize }: { url: string; maxSize?: number }) {
  const { scene } = useGLTF(url);
  const { obj, scale } = useMemo(() => {
    const obj = scene.clone(true);
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    obj.position.set(-center.x, -box.min.y, -center.z);
    const wrap = new THREE.Group();
    wrap.add(obj);
    const scale = maxSize ? Math.min(1, maxSize / Math.max(size.x, size.z)) : 1;
    return { obj: wrap, scale };
  }, [scene, maxSize]);
  useEffect(() => {
    obj.traverse((o) => ((o as THREE.Mesh).isMesh ? ((o as THREE.Mesh).castShadow = true) : null));
  }, [obj]);
  return <primitive object={obj} scale={scale} />;
}

export function HouseModel({ url, position, maxSize, rotationY = 0 }: { url: string; position?: [number, number, number]; maxSize?: number; rotationY?: number }) {
  return (
    <group position={position} rotation-y={rotationY}>
      <Suspense fallback={null}>
        <Model url={url} maxSize={maxSize} />
      </Suspense>
    </group>
  );
}
