// The drone tour: out over the houses, along the avenue to the bay, round downtown and back down the main street to
// the overview. Stops are placed with the city's own compass (see city/frame.ts), so any site gets a tour that fits.
import * as THREE from "three";
import type { CityFrame } from "./city/frame";
import { boulevardU } from "./city/frame";

interface Stop { t: number; eye: THREE.Vector3; look: THREE.Vector3 }
export interface Tour { length: number; at(t: number, eye: THREE.Vector3, look: THREE.Vector3): void }

export function makeTour(
  f: CityFrame, line: number[][], start: { eye: THREE.Vector3; look: THREE.Vector3 }, end: { eye: THREE.Vector3; look: THREE.Vector3 },
  heightAt: (x: number, z: number) => number,
): Tour {
  const base = heightAt(f.cx, f.cz), { u: cu, v: cv, r } = f.core;
  const p = (u: number, v: number, h: number) => { const [x, z] = f.toXZ(u, v); return new THREE.Vector3(x, base + h, z); };
  const on = (k: number, h: number) => { const q = line[Math.min(line.length - 1, Math.round(k * (line.length - 1)))]; return new THREE.Vector3(q[0], heightAt(q[0], q[1]) + h, q[1]); };
  const b = boulevardU(f), core = p(cu, cv, 95);
  const stops: [number, THREE.Vector3, THREE.Vector3][] = [
    [0, start.eye, start.look],
    [6, p(f.hu * 0.7, f.hv + 40, 62), p(b, f.hv + 520, 30)],
    [11, p(b + 40, f.hv + 480, 58), p(cu + 60, cv + 60, 70)],
    [16, p(cu + r * 1.75, cv + 180, 92), core],
    [21, p(cu + r * 0.9, cv + 620, 74), core],
    [27, p(cu - r * 1.5, cv + 420, 118), core],
    [32, p(cu - r * 1.6, cv - 260, 128), p(cu + 80, cv - 60, 70)],
    [37, p(-f.hu - 110, f.hv + 60, 58), p(0, 0, 4)],
  ];
  if (line.length > 3) stops.push([43, on(0.05, 19), on(0.4, 5)], [48, on(0.42, 11), on(0.85, 4)], [52, on(0.6, 26), on(0.98, 3)]);
  stops.push([stops[stops.length - 1][0] + 9, end.eye, end.look]);
  const keys: Stop[] = stops.map(([t, eye, look]) => ({ t, eye, look }));
  const length = keys[keys.length - 1].t;
  const m0 = new THREE.Vector3(), m1 = new THREE.Vector3();
  /** Smooth through every stop with its own timing; the flight begins and ends at rest. */
  const along = (t: number, k: "eye" | "look", out: THREE.Vector3) => {
    let i = 0;
    while (i < keys.length - 2 && t > keys[i + 1].t) i++;
    const slope = (j: number, m: THREE.Vector3) => (j <= 0 || j >= keys.length - 1 ? m.set(0, 0, 0) : m.copy(keys[j + 1][k]).sub(keys[j - 1][k]).divideScalar(keys[j + 1].t - keys[j - 1].t));
    const a = keys[i], c = keys[i + 1], d = c.t - a.t, s = THREE.MathUtils.clamp((t - a.t) / d, 0, 1), s2 = s * s, s3 = s2 * s;
    slope(i, m0); slope(i + 1, m1);
    out.set(0, 0, 0).addScaledVector(a[k], 2 * s3 - 3 * s2 + 1).addScaledVector(m0, (s3 - 2 * s2 + s) * d).addScaledVector(c[k], 3 * s2 - 2 * s3).addScaledVector(m1, (s3 - s2) * d);
  };
  return {
    length,
    at(t, eye, look) {
      along(t, "eye", eye); along(t, "look", look);
      eye.y = Math.max(eye.y, heightAt(eye.x, eye.z) + 4);
    },
  };
}
