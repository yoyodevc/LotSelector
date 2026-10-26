import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { sunPosition } from "./celestial";
import { useSceneTime } from "./SkySystem";
import type { LampSpot } from "./Streets";

const deg = Math.PI / 180;
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const POLE_H = 6.5, ARM = 1.4;

/** Soft round glow, drawn once on a canvas. */
function glowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, "rgba(255,214,150,1)");
  grd.addColorStop(0.35, "rgba(255,190,110,0.45)");
  grd.addColorStop(1, "rgba(255,170,80,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Instanced street lamps. Lit from dusk: the head glows, a halo hangs around it and a warm pool lies on the road.
 *  No real point lights, so a hundred lamps cost the same as one. */
export function StreetLamps({ spots }: { spots: LampSpot[] }) {
  const date = useSceneTime();
  const night = useMemo(() => 1 - smooth(-6, 3, sunPosition(date).alt / deg), [date]);

  const pole = useRef<THREE.InstancedMesh>(null!);
  const arm = useRef<THREE.InstancedMesh>(null!);
  const head = useRef<THREE.InstancedMesh>(null!);
  const halo = useRef<THREE.InstancedMesh>(null!);
  const pool = useRef<THREE.InstancedMesh>(null!);
  const tex = useMemo(glowTexture, []);

  useLayoutEffect(() => {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
    spots.forEach((p, i) => {
      q.setFromAxisAngle(up, p.rot);
      const at = (lx: number, y: number) => new THREE.Vector3(p.x + Math.cos(p.rot) * lx, y, p.z - Math.sin(p.rot) * lx);
      pole.current.setMatrixAt(i, m.compose(at(0, POLE_H / 2), q, s));
      arm.current.setMatrixAt(i, m.compose(at(ARM / 2, POLE_H), q, s));
      head.current.setMatrixAt(i, m.compose(at(ARM, POLE_H - 0.1), q, s));
      halo.current.setMatrixAt(i, m.compose(at(ARM, POLE_H - 0.3), new THREE.Quaternion(), s));
      pool.current.setMatrixAt(i, m.compose(at(ARM, 0.34), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2), s));
    });
    for (const r of [pole, arm, head, halo, pool]) {
      r.current.instanceMatrix.needsUpdate = true;
      r.current.count = spots.length;
    }
  }, [spots]);

  const n = Math.max(1, spots.length);
  return (
    <group>
      <instancedMesh ref={pole} args={[undefined, undefined, n]} frustumCulled={false}>
        <cylinderGeometry args={[0.07, 0.11, POLE_H, 8]} />
        <meshStandardMaterial color="#3a4140" roughness={0.6} metalness={0.4} />
      </instancedMesh>
      <instancedMesh ref={arm} args={[undefined, undefined, n]} frustumCulled={false}>
        <boxGeometry args={[ARM, 0.07, 0.07]} />
        <meshStandardMaterial color="#3a4140" roughness={0.6} metalness={0.4} />
      </instancedMesh>
      <instancedMesh ref={head} args={[undefined, undefined, n]} frustumCulled={false}>
        <boxGeometry args={[0.7, 0.14, 0.26]} />
        <meshStandardMaterial color="#e9e4d2" emissive="#ffc87a" emissiveIntensity={0.05 + 2.6 * night} roughness={0.5} />
      </instancedMesh>
      <instancedMesh ref={halo} args={[undefined, undefined, n]} frustumCulled={false} visible={night > 0.02} renderOrder={5}>
        <planeGeometry args={[7, 7]} />
        <meshBasicMaterial map={tex} transparent opacity={0.75 * night} depthWrite={false} blending={THREE.AdditiveBlending} fog={false} />
      </instancedMesh>
      <instancedMesh ref={pool} args={[undefined, undefined, n]} frustumCulled={false} visible={night > 0.02} renderOrder={4}>
        <planeGeometry args={[20, 20]} />
        <meshBasicMaterial map={tex} transparent opacity={0.5 * night} depthWrite={false} blending={THREE.AdditiveBlending} polygonOffset polygonOffsetFactor={-8} polygonOffsetUnits={-8} />
      </instancedMesh>
    </group>
  );
}
