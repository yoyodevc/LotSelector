// Touch devices get a lighter 3D scene. Android GPUs (Adreno, Mali) drop the whole WebGL context
// when one frame asks for too much memory or time, which leaves the map blank; iPhones are more forgiving.
const hasWindow = typeof window !== "undefined";
export const LOW_POWER = hasWindow && (window.matchMedia?.("(pointer: coarse)").matches || window.innerWidth < 720);
// contact shadows (ambient occlusion) under trees, eaves and between lots; desktop only
export const HIGH_QUALITY = hasWindow && !LOW_POWER && (navigator.hardwareConcurrency ?? 4) >= 4;
