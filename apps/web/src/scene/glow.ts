// How dark it is, shared by everything that lights up after sunset: lot edges, house windows, lamps.
// One uniform object, so changing the hour updates every shader without recompiling anything.
import * as THREE from "three";

export const NIGHT = { value: 0 };

const windows = new Set<THREE.MeshStandardMaterial>();
const WARM = new THREE.Color("#ffb763");

/** Glass in a house model: the panes glow warm from inside once it gets dark. */
export function registerWindow(m: THREE.MeshStandardMaterial) {
  windows.add(m);
  m.emissive = WARM.clone();
  m.emissiveIntensity = windowGlow(NIGHT.value);
}

const windowGlow = (n: number) => 2.4 * n;

export function setNight(n: number) {
  NIGHT.value = n;
  for (const m of windows) m.emissiveIntensity = windowGlow(n);
}

/** True for a material that looks like window glass: named so, or smooth and shiny, or see-through. */
export function looksLikeGlass(m: THREE.Material) {
  const s = m as THREE.MeshStandardMaterial;
  if (/glass|window|glaz|pane/i.test(m.name)) return true;
  if (m.transparent && m.opacity < 0.9) return true;
  return (s.metalness ?? 0) >= 0.3 && (s.roughness ?? 1) <= 0.2;
}

/** The sky as the water sees it: kept current by the daylight rig, read by reflective surfaces. */
export const SKY = {
  uHorizon: { value: new THREE.Color("#dde7ec") },
  uZenith: { value: new THREE.Color("#4c84c8") },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunColor: { value: new THREE.Color("#fff2d6") },
  uNight: NIGHT,
};
