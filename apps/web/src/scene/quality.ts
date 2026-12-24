// Rendering quality: a starting tier guessed from the device, then adjusted from measured frame times.
import type { Tier } from "../store";

// Touch devices get a lighter 3D scene. Android GPUs (Adreno, Mali) drop the whole WebGL context
// when one frame asks for too much memory or time, which leaves the map blank; iPhones are more forgiving.
export const LOW_POWER = typeof window !== "undefined" && (window.matchMedia?.("(pointer: coarse)").matches || window.innerWidth < 720);

/**
 * How much of the city is built, chosen once before the scene is made (the tier below can change while it runs):
 * 0 weak phones and machines without a graphics chip, 1 ordinary phones and small laptops, 2 everything else.
 */
export type Detail = 0 | 1 | 2;

export interface TierSettings {
  dpr: number;
  shadows: boolean;
  shadowMap: number;
  /** second, wide shadow map for the city around the site, 0 for none */
  farMap: number;
  /** ambient occlusion and SMAA (post processing) */
  effects: boolean;
  /** side of the carpet of grass clumps that follows the camera, 0 for none */
  grass: number;
  trees: number; // share of the context trees that are drawn, 0..1
  /** width of the painted cloud texture */
  clouds: number;
  /** glow around lamps, windows and lot edges (post processing) */
  bloom: boolean;
  /** the bay mirrors the skyline */
  mirror: boolean;
  /** cars on the move */
  cars: number;
  /** pictures per second while nothing but the traffic moves, 0 for a still city */
  life: number;
}

export function tierSettings(tier: Tier, detail: Detail = LOW_POWER ? 1 : 2): TierSettings {
  const phone = detail < 2;
  const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  if (tier === 0) return { dpr: Math.min(dpr, detail === 0 ? 1.15 : 1.25), shadows: false, shadowMap: 0, farMap: 0, effects: false, grass: 0, trees: detail === 0 ? 1 : 0.6, clouds: 1024, bloom: false, mirror: false, cars: detail === 0 ? 24 : 60, life: 0 };
  // phones (Android GPUs especially) lose the WebGL context when a frame asks too much, so touch screens stay at 1.5x
  if (tier === 1) return { dpr: Math.min(dpr, phone ? 1.5 : 1.75), shadows: true, shadowMap: phone ? 1536 : 2048, farMap: phone ? 1024 : 2048, effects: false, grass: phone ? 110 : 200, trees: phone ? 0.8 : 0.7, clouds: phone ? 1024 : 2048, bloom: false, mirror: false, cars: phone ? 90 : 220, life: phone ? 24 : 60 };
  return { dpr: Math.min(dpr, phone ? 1.5 : 2), shadows: true, shadowMap: phone ? 2048 : 4096, farMap: phone ? 1024 : 4096, effects: true, grass: phone ? 140 : 320, trees: 1, clouds: 2048, bloom: true, mirror: !phone, cars: phone ? 140 : 420, life: phone ? 30 : 60 };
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

// Entry-level and old phone chips. Newer mid-range ones (Adreno 6[2-9]x and 7xx, Mali-G6x up) manage the ordinary phone scene.
const WEAK_CHIP = /adreno \(tm\) ([2-5]\d\d|6[01]\d)\b|mali-(4|t\d|g31|g51|g52|g57)|powervr|videocore|sgx|vivante|swiftshader|llvmpipe|software|basic render/;
const SMALL_CHIP = /intel.*(hd|uhd) graphics|radeon\(?t?m?\)? (r[2-7]|hd)|geforce (gt?|mx) ?[1-9]\d\d?\b/;

const CHOICE = "lot-map-detail", OPENING = "lot-map-opening", MONTH = 30 * 864e5;
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string | null) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode: nothing is remembered */ } };

/** Remembers what this device can carry: after a crash or a lost graphics context, or because the visitor picked it. */
export function rememberDetail(d: Detail | null) { write(CHOICE, d == null ? null : JSON.stringify({ d, t: Date.now() })); }
function remembered(): Detail | null {
  try {
    const m = JSON.parse(read(CHOICE) ?? "null");
    return m && Date.now() - m.t < MONTH && [0, 1, 2].includes(m.d) ? m.d : null;
  } catch { return null; }
}
/** Marks the map as being opened. If the mark is still there on the next visit, the browser died on the way, and the light scene is used. */
export const opening = {
  start: () => { write(OPENING, "1"); window.addEventListener("pagehide", opening.done); },
  done: () => { write(OPENING, null); window.removeEventListener("pagehide", opening.done); },
};

const flag = (name: string) => { const m = typeof location !== "undefined" ? new RegExp(`[?&]${name}=([012])`).exec(location.search) : null; return m ? (Number(m[1]) as 0 | 1 | 2) : null; };

let guess: { detail: Detail; tier: Tier } | null = null;
/** First guess, before any frame is drawn: how much to build, and which tier to draw it with. */
export function firstGuess(): { detail: Detail; tier: Tier } {
  if (guess) return guess;
  if (typeof window === "undefined") return { detail: 1, tier: 1 };
  const t = flag("tier"), d = flag("detail");
  if (t != null || d != null) return (guess = { detail: d ?? (t === 0 ? 0 : LOW_POWER ? 1 : 2), tier: t ?? (d as Tier) });
  const gpu = gpuName().toLowerCase(), cores = navigator.hardwareConcurrency ?? 4, memory = (navigator as any).deviceMemory ?? 4;
  if (read(OPENING)) { rememberDetail(0); write(OPENING, null); }
  let detail: Detail = LOW_POWER ? 1 : SMALL_CHIP.test(gpu) || cores <= 4 ? 1 : 2;
  if (WEAK_CHIP.test(gpu) || cores <= 2 || memory <= 2 || (LOW_POWER && memory <= 3)) detail = 0;
  detail = remembered() ?? detail;
  return (guess = { detail, tier: detail });
}

/**
 * Watches frame times and says when to step down or back up. Gaps longer than `idle` ms are ignored when the map
 * draws on demand; while something keeps moving every gap is a frame that took that long, however slow the phone.
 */
export function makeGovernor(onChange: (dir: -1 | 1) => void, moving: () => boolean) {
  let slow = 0, fast = 0, ema = 16, last = 0, downs = 0, cooldown = 0, before = false;
  return (now: number) => {
    const dt = now - last, running = before;
    last = now;
    before = moving();
    if (dt <= 0 || dt > (running ? 1500 : 120)) return; // first frame after a pause
    ema += (Math.min(dt, 250) - ema) * (dt > 60 ? 0.25 : 0.1);
    if (cooldown > 0) { cooldown--; return; }
    if (ema > 27) { slow += dt; fast = 0; } else if (ema < 17.5) { fast++; slow = 0; } else { slow = fast = 0; }
    // about a second of slow frames, at least eight of them, whatever their length
    if (slow > Math.max(1000, ema * 8)) {
      slow = 0; downs++; cooldown = 20; ema = 16;
      onChange(-1);
    } else if (fast > 360 && downs === 0) {
      // only climb if this device has never had to step down, so it cannot flip back and forth
      fast = 0; cooldown = 90;
      onChange(1);
    }
  };
}
