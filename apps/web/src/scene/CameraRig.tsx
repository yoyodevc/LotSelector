import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import type { OrbitControls as OC } from "three-stdlib";
import { useStore } from "../store";

interface Props {
  focus: { x: number; y: number; z: number; radius: number } | null;
  overview: { x: number; z: number; radius: number };
}

/** OrbitControls plus an interruptible fly-to for the selected lot and the view presets. */
export function CameraRig({ focus, overview }: Props) {
  const controls = useRef<OC>(null!);
  const { camera } = useThree();
  const goal = useRef<{ target: THREE.Vector3; pos: THREE.Vector3 } | null>(null);
  const view = useStore((s) => s.view);
  const lastView = useRef(view.n);
  const reduced = useRef(typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches);

  const overviewGoal = () => {
    const target = new THREE.Vector3(overview.x, 0, overview.z);
    const pos = new THREE.Vector3(overview.x + overview.radius * 0.75, overview.radius * 1.45, overview.z + overview.radius * 2.1);
    // on desktop the Find a lot panel covers the left of the screen: aim a little to the left of the
    // site so the whole subdivision lands in the free area
    if (typeof window !== "undefined" && window.innerWidth >= 720) {
      const toCam = new THREE.Vector3(pos.x - target.x, 0, pos.z - target.z).normalize();
      const screenLeft = new THREE.Vector3(-toCam.z, 0, toCam.x).multiplyScalar(overview.radius * 0.2);
      target.add(screenLeft);
      pos.add(screenLeft);
    }
    return { target, pos };
  };

  // initial overview camera
  useEffect(() => {
    const g = overviewGoal();
    camera.position.copy(g.pos);
    controls.current.target.copy(g.target);
    controls.current.update();
  }, [overview.x, overview.z, overview.radius, camera]); // eslint-disable-line react-hooks/exhaustive-deps

  const focusGoal = () => {
    if (!focus) return overviewGoal();
    const target = new THREE.Vector3(focus.x, focus.y, focus.z);
    // keep the current viewing direction, but stay above a comfortable oblique angle
    const dir = camera.position.clone().sub(controls.current.target).normalize();
    dir.y = Math.max(dir.y, 0.55);
    dir.normalize();
    // frame the lot in the part of the screen the details panel leaves free:
    // left of centre on desktop (panel on the right), upper half on phones (sheet at the bottom)
    const toCam = new THREE.Vector3(dir.x, 0, dir.z).normalize();
    const right = new THREE.Vector3(-toCam.z, 0, toCam.x);
    const phone = typeof window !== "undefined" && window.innerWidth < 720;
    const aim = target.clone().add(phone ? toCam.multiplyScalar(18) : right.multiplyScalar(-14));
    return { target: aim, pos: aim.clone().add(dir.multiplyScalar(Math.max(62, focus.radius * 4.6))) };
  };

  // selection changes: fly to the lot (or back out when cleared)
  useEffect(() => {
    goal.current = focusGoal();
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  // view preset buttons
  useEffect(() => {
    if (view.n === lastView.current) return;
    lastView.current = view.n;
    if (view.preset === "overview") goal.current = overviewGoal();
    else if (view.preset === "lot") goal.current = focusGoal();
    else {
      const c = focus ?? { x: overview.x, z: overview.z, y: 0 };
      const target = new THREE.Vector3(c.x, 0, c.z);
      goal.current = { target, pos: new THREE.Vector3(c.x, (focus ? 90 : overview.radius * 2.9), c.z + 0.01) };
    }
  }, [view]); // eslint-disable-line react-hooks/exhaustive-deps

  useFrame((_, dt) => {
    const g = goal.current;
    if (!g) return;
    // exponential ease-out: fast start, soft landing, frame-rate independent
    const k = reduced.current ? 1 : 1 - Math.pow(0.0008, Math.min(dt, 0.05));
    controls.current.target.lerp(g.target, k);
    camera.position.lerp(g.pos, k);
    controls.current.update();
    if (camera.position.distanceTo(g.pos) < 0.05 && controls.current.target.distanceTo(g.target) < 0.05) goal.current = null;
  });

  return (
    <OrbitControls
      ref={controls as any}
      makeDefault
      enableDamping
      dampingFactor={0.09}
      maxPolarAngle={Math.PI / 2 - 0.08}
      minDistance={10}
      maxDistance={overview.radius * 5}
      screenSpacePanning={false}
      onStart={() => (goal.current = null)}
    />
  );
}
