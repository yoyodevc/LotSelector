import { create } from "zustand";
import type { Lot, Status } from "../api";

export interface Filters {
  statuses: Status[];
  minPrice: string;
  maxPrice: string;
  minArea: string;
  maxArea: string;
  search: string;
}

export const defaultFilters: Filters = {
  statuses: ["available", "reserved", "sold"],
  minPrice: "",
  maxPrice: "",
  minArea: "",
  maxArea: "",
  search: "",
};

export function lotMatches(lot: Lot, f: Filters): boolean {
  if (!f.statuses.includes(lot.status)) return false;
  if (f.minPrice !== "" && lot.price < Number(f.minPrice)) return false;
  if (f.maxPrice !== "" && lot.price > Number(f.maxPrice)) return false;
  if (f.minArea !== "" && lot.areaSqm < Number(f.minArea)) return false;
  if (f.maxArea !== "" && lot.areaSqm > Number(f.maxArea)) return false;
  const q = f.search.trim().toLowerCase();
  if (q && !lot.lotNumber.toLowerCase().includes(q)) return false;
  return true;
}

export interface Layers {
  houses: boolean; // houses on sold and reserved lots
  trees: boolean;
  grass: boolean;
  labels: boolean; // lot numbers and street names
}

export type ViewPreset = "overview" | "top" | "lot" | "street";

/** Which house stands on the selected lot: the lot's default, none, or a model the buyer picked. */
export type Preview = "auto" | "none" | number;

/** Rendering quality: 0 saves battery (no shadows), 1 is the phone default, 2 adds ambient occlusion and grass. */
export type Tier = 0 | 1 | 2;

export interface ModelLoad { loaded: number; total: number; done: boolean; error?: string; warnings?: string[] }

interface State {
  selectedId: number | null;
  hoveredId: number | null;
  /** lot reached with the keyboard (Tab on the map); drawn like hover */
  focusId: number | null;
  preview: Preview;
  modalModelId: number | null; // house model shown in the model viewer
  filters: Filters;
  layers: Layers;
  /** bumped every time a preset is requested, so the same preset can be asked for twice */
  view: { preset: ViewPreset; n: number };
  mode: "map" | "list";
  /** local hour at the site that the lighting shows */
  hour: number;
  /** the drone tour is flying; the panels step aside for it */
  tour: boolean;
  /** an hour the light is easing toward (the Day, Golden hour and Night buttons), or null */
  hourGoal: number | null;
  tier: Tier;
  /** how much of the city is built: 0 weak phones, 1 phones, 2 computers. Changing it makes the scene again. */
  detail: Tier;
  /** pixels drawn per CSS pixel at most, once measured on this device; 0 before */
  sharp: number;
  /** download progress of each house model file, by URL */
  modelLoads: Record<string, ModelLoad>;
  /** the first frame of the site has been drawn */
  sceneReady: boolean;
  /** why the map fell back to the list, shown above it */
  notice: string;
  select: (id: number | null) => void;
  hover: (id: number | null) => void;
  setFocus: (id: number | null) => void;
  setPreview: (p: Preview) => void;
  setModalModel: (id: number | null) => void;
  setFilters: (f: Partial<Filters>) => void;
  resetFilters: () => void;
  toggleLayer: (k: keyof Layers) => void;
  requestView: (preset: ViewPreset) => void;
  setMode: (m: "map" | "list") => void;
  setHour: (h: number) => void;
  goHour: (h: number) => void;
  setTour: (b: boolean) => void;
  setTier: (t: Tier) => void;
  setDetail: (d: Tier) => void;
  setModelLoad: (url: string, l: ModelLoad) => void;
  setSceneReady: (b: boolean) => void;
  setNotice: (s: string) => void;
}

/** The light the map opens with: late afternoon, when the sun is warm and the shadows are long. `?hour=` overrides it. */
export const DEFAULT_HOUR = 16.75;
/** The three moods the map offers in one tap. */
export const SKY_PRESETS = [
  { id: "day", label: "Day", hour: 10.5, icon: "sun" },
  { id: "golden", label: "Golden hour", hour: DEFAULT_HOUR, icon: "sunset" },
  { id: "night", label: "Night", hour: 19.75, icon: "moon" },
] as const;
function initialHour() {
  const m = typeof location !== "undefined" ? /[?&]hour=([\d.]+)/.exec(location.search) : null;
  const h = m ? Number(m[1]) : NaN;
  return h >= 0 && h <= 24 ? h : DEFAULT_HOUR;
}

export const useStore = create<State>((set) => ({
  selectedId: null,
  hoveredId: null,
  focusId: null,
  preview: "auto",
  modalModelId: null,
  filters: defaultFilters,
  layers: { houses: true, trees: true, grass: true, labels: true },
  view: { preset: "overview", n: 0 },
  mode: "map",
  hour: initialHour(),
  hourGoal: null,
  tour: false,
  tier: 1,
  detail: 1,
  sharp: 0,
  modelLoads: {},
  sceneReady: false,
  notice: "",
  select: (id) => set((s) => (s.selectedId === id ? s : { selectedId: id, preview: "auto" })),
  hover: (id) => set((s) => (s.hoveredId === id ? s : { hoveredId: id })),
  setFocus: (id) => set({ focusId: id }),
  setPreview: (preview) => set({ preview }),
  setModalModel: (id) => set({ modalModelId: id }),
  setFilters: (f) => set((s) => ({ filters: { ...s.filters, ...f } })),
  resetFilters: () => set({ filters: defaultFilters }),
  toggleLayer: (k) => set((s) => ({ layers: { ...s.layers, [k]: !s.layers[k] } })),
  requestView: (preset) => set((s) => ({ tour: false, view: { preset, n: s.view.n + 1 } })),
  setMode: (mode) => set({ mode, tour: false }),
  setHour: (hour) => set({ hour, hourGoal: null }),
  goHour: (hourGoal) => set({ hourGoal }),
  setTour: (tour) => set((s) => (s.tour === tour ? s : { tour })),
  setTier: (tier) => set({ tier }),
  setDetail: (detail) => set({ detail, sharp: 0 }),
  setModelLoad: (url, l) => set((s) => ({ modelLoads: { ...s.modelLoads, [url]: l } })),
  setSceneReady: (sceneReady) => set({ sceneReady }),
  setNotice: (notice) => set({ notice }),
}));

/** Frontage is the first edge (the one on the road, as in the seeded and drawn lots);
 *  depth is the average of the two side edges, so wedge-shaped lots get a fair figure. */
export function lotDims(poly: number[][]) {
  const len = (a: number[], b: number[]) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (poly.length < 3) return { frontage: 0, depth: 0 };
  const e = poly.map((p, i) => len(p, poly[(i + 1) % poly.length]));
  if (poly.length === 4) return { frontage: e[0], depth: (e[1] + e[3]) / 2 };
  return { frontage: e[0], depth: e[1] };
}

export const fmtM = (n: number) => `${n.toFixed(1)} m`;
