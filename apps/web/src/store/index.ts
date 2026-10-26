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
  context: boolean; // neighbouring buildings
  trees: boolean;
  grass: boolean;
  labels: boolean; // lot numbers painted on the lots
}

export type ViewPreset = "overview" | "top" | "lot";

interface State {
  selectedId: number | null;
  hoveredId: number | null;
  previewModelId: number | null; // house model shown on the selected lot
  modalModelId: number | null; // house model shown in the modal viewer
  filters: Filters;
  layers: Layers;
  /** bumped every time a preset is requested, so the same preset can be asked for twice */
  view: { preset: ViewPreset; n: number };
  mode: "map" | "list";
  /** live = follow the real clock at the site; otherwise show today at a fixed local hour */
  time: { live: boolean; hour: number };
  select: (id: number | null) => void;
  hover: (id: number | null) => void;
  setPreviewModel: (id: number | null) => void;
  setModalModel: (id: number | null) => void;
  setFilters: (f: Partial<Filters>) => void;
  resetFilters: () => void;
  toggleLayer: (k: keyof Layers) => void;
  requestView: (preset: ViewPreset) => void;
  setMode: (m: "map" | "list") => void;
  setTime: (t: Partial<{ live: boolean; hour: number }>) => void;
}

export const useStore = create<State>((set) => ({
  selectedId: null,
  hoveredId: null,
  previewModelId: null,
  modalModelId: null,
  filters: defaultFilters,
  layers: { context: true, trees: true, grass: true, labels: true },
  view: { preset: "overview", n: 0 },
  mode: "map",
  time: { live: true, hour: 10 },
  select: (id) => set((s) => (s.selectedId === id ? s : { selectedId: id, previewModelId: null })),
  hover: (id) => set({ hoveredId: id }),
  setPreviewModel: (id) => set({ previewModelId: id }),
  setModalModel: (id) => set({ modalModelId: id }),
  setFilters: (f) => set((s) => ({ filters: { ...s.filters, ...f } })),
  resetFilters: () => set({ filters: defaultFilters }),
  toggleLayer: (k) => set((s) => ({ layers: { ...s.layers, [k]: !s.layers[k] } })),
  requestView: (preset) => set((s) => ({ view: { preset, n: s.view.n + 1 } })),
  setMode: (mode) => set({ mode }),
  setTime: (t) => set((s) => ({ time: { ...s.time, ...t } })),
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
