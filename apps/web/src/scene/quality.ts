// Rendering quality: a starting tier guessed from the device, then adjusted from measured frame times.
import type { Tier } from "../store";

// Touch devices get a lighter 3D scene. Android GPUs (Adreno, Mali) drop the whole WebGL context
// when one frame asks for too much memory or time, which leaves the map blank; iPhones are more forgiving.
export const LOW_POWER = typeof window !== "undefined" && (window.matchMedia?.("(pointer: coarse)").matches || window.innerWidth < 720);

export interface TierSettings {
  dpr: number;
  shadows: boolean;
  shadowMap: number;
  /** ambient occlusion and SMAA (post processing) */
  effects: boolean;
  /** side of the carpet of grass clumps that follows the camera, 0 for none */
  grass: number;
  trees: number; // share of the context trees that are drawn, 0..1
  /** octaves of cloud noise in the sky shader, 0 for a clear sky */
  clouds: number;
  /** glow around lamps, windows and lot edges (post processing) */
  bloom: boolean;
}

export function tierSettings(tier: Tier): TierSettings {
  const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  if (tier === 0) return { dpr: Math.min(dpr, 1.25), shadows: false, shadowMap: 0, effects: false, grass: 0, trees: 0.4, clouds: 0, bloom: false };
  // phones (Android GPUs especially) lose the WebGL context when a frame asks too much, so touch screens stay at 1.5x
  if (tier === 1) return { dpr: Math.min(dpr, LOW_POWER ? 1.5 : 1.75), shadows: true, shadowMap: 1024, effects: false, grass: LOW_POWER ? 110 : 200, trees: 0.6, clouds: 3, bloom: false };
  return { dpr: Math.min(dpr, LOW_POWER ? 1.5 : 2), shadows: true, shadowMap: 2048, effects: true, grass: LOW_POWER ? 140 : 320, trees: 1, clouds: 4, bloom: true };
}

/** Name of the graphics chip as the browser reports it, or "" when it will not say. */
function gpuName(): string {
  try {
    const gl = document.createElement("canvas").getContext("webgl");
    if (!gl) return "";
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return name;
  } catch {
    return "";
  }
}

/** First guess, before any frame is drawn. */
export function initialTier(): Tier {
  if (typeof window === "undefined") return 1;
  const forced = /[?&]tier=([012])/.exec(location.search);
  if (forced) return Number(forced[1]) as Tier;
  const gpu = gpuName().toLowerCase();
  const cores = navigator.hardwareConcurrency ?? 4;
  const memory = (navigator as any).deviceMemory ?? 4;
  const small = Math.min(window.innerWidth, window.innerHeight) < 720;
  const touch = matchMedia("(pointer: coarse)").matches;
  // software rendering and old or entry-level phone chips
  if (/swiftshader|llvmpipe|software|basic render/.test(gpu)) return 0;
  if (/mali-(4|t[0-9])|adreno \(tm\) [2-5]\d\d|powervr (sgx|rogue ge)|videocore/.test(gpu)) return 0;
  if (cores <= 2 || memory <= 2) return 0;
  if (small || touch) return 1;
  if (cores < 6 || /intel.*(hd|uhd) graphics [3-6]\d\d/.test(gpu)) return 1;
  return 2;
}

/**
 * Watches frame times while the scene is actually animating (the map draws on demand, so idle gaps are ignored)
 * and says when to step the tier down or back up.
 */
export function makeGovernor(onChange: (dir: -1 | 1) => void) {
  let slow = 0, fast = 0, ema = 16, last = 0, downs = 0, cooldown = 0;
  return (now: number) => {
    const dt = now - last;
    last = now;
    if (dt <= 0 || dt > 120) return; // first frame after idle
    ema += (dt - ema) * 0.1;
    if (cooldown > 0) { cooldown--; return; }
    if (ema > 26) { slow++; fast = 0; } else if (ema < 17.5) { fast++; slow = 0; } else { slow = fast = 0; }
    if (slow > 40) {
      slow = 0; downs++; cooldown = 90; ema = 16;
      onChange(-1);
    } else if (fast > 360 && downs === 0) {
      // only climb if this device has never had to step down, so it cannot flip back and forth
      fast = 0; cooldown = 90;
      onChange(1);
    }
  };
}
