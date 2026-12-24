import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { useStore } from "../store";

/** True when the page was opened with ?probe in the URL. Read once, because the app rewrites the query string. */
export const PROBE = typeof location !== "undefined" && /[?&]probe\b/.test(location.search);

/** Set while a screenshot script holds the camera: the camera rig then leaves it alone. */
export const PROBE_VIEW: { on: boolean; flight: { t: number } | null } = { on: false, flight: null };

export interface LotSceneProbe {
  /** frames drawn since load */
  frames: number;
  /** ms since navigation start when the first frame was drawn */
  firstFrameAt: number | null;
  /** draw calls and triangles of the last complete frame, across every render pass */
  last: { calls: number; triangles: number };
  /** highest draw call count seen since the last resetPeak() */
  peakCalls: number;
  resetPeak(): void;
  memory(): { geometries: number; textures: number; programs: number };
  contexts(): number;
  /** screen position (CSS px, relative to the page) of a world point */
  project(x: number, y: number, z: number): { x: number; y: number };
  camera(): { position: number[]; target: number[] };
  /** puts the camera somewhere for a screenshot, outside the usual limits */
  view(position: number[], target: number[], fov?: number): void;
  /** stops the draw loop, for screenshots on machines without a graphics chip; step() then draws one frame */
  hold(): void;
  step(dt?: number): number;
  /** jumps to a second of the running drone tour */
  seek(t: number): void;
  store: typeof useStore;
  scene: THREE.Scene;
}

/**
 * Test and measurement hook, only mounted with ?probe. Exposes renderer counters and a world-to-screen
 * helper on window.__lotScene so the Playwright scripts in apps/web/scripts can measure and click.
 */
export function PerfProbe() {
  const { gl, camera, controls, invalidate, advance, setFrameloop, scene } = useThree();
  const probe = useRef<LotSceneProbe | null>(null);
  const clock = useRef(0);

  useEffect(() => {
    gl.info.autoReset = false;
    const p: LotSceneProbe = {
      frames: 0,
      firstFrameAt: null,
      last: { calls: 0, triangles: 0 },
      peakCalls: 0,
      resetPeak: () => { p.peakCalls = 0; },
      memory: () => ({ geometries: gl.info.memory.geometries, textures: gl.info.memory.textures, programs: gl.info.programs?.length ?? 0 }),
      seek: (t) => { if (PROBE_VIEW.flight) PROBE_VIEW.flight.t = t; },
      contexts: () => document.querySelectorAll("canvas").length,
      project: (x, y, z) => {
        const v = new THREE.Vector3(x, y, z).project(camera);
        const r = gl.domElement.getBoundingClientRect();
        return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
      },
      camera: () => ({ position: camera.position.toArray(), target: ((controls as any)?.target as THREE.Vector3 | undefined)?.toArray() ?? [0, 0, 0] }),
      view: (position, target, fov) => {
        const c = controls as any, cam = camera as THREE.PerspectiveCamera;
        PROBE_VIEW.on = true;
        c.enabled = false;
        cam.position.fromArray(position);
        c.target.fromArray(target);
        if (fov) cam.fov = fov;
        cam.lookAt(c.target);
        cam.updateProjectionMatrix();
        invalidate();
      },
      hold: () => setFrameloop("never"),
      step: (dt = 16) => {
        const t = performance.now();
        clock.current += dt / 1000;
        advance(clock.current);
        gl.getContext().finish();
        return performance.now() - t;
      },
      store: useStore,
      scene,
    };
    probe.current = p;
    (window as any).__lotScene = p;
    return () => {
      gl.info.autoReset = true;
      delete (window as any).__lotScene;
    };
  }, [gl, camera, controls, invalidate, advance, setFrameloop, scene]);

  // runs before everything else in a frame: what the counters hold now is the whole previous frame
  useFrame(() => {
    const p = probe.current;
    if (!p) return;
    if (p.frames > 0) {
      p.last = { calls: gl.info.render.calls, triangles: gl.info.render.triangles };
      p.peakCalls = Math.max(p.peakCalls, p.last.calls);
    }
    gl.info.reset();
    p.frames++;
    if (p.firstFrameAt == null) p.firstFrameAt = performance.now();
  }, -1000);

  return null;
}
