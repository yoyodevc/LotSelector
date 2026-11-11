export type Status = "available" | "reserved" | "sold";

export interface HouseModel {
  id: number;
  name: string;
  description: string | null;
  floorAreaSqm: number;
  bedrooms: number;
  bathrooms: number;
  glbUrl: string | null;
  thumbnailUrl: string | null;
}

export interface Lot {
  id: number;
  blockId: number;
  lotNumber: string;
  areaSqm: number;
  price: number;
  status: Status;
  polygon: number[][];
  elevation: number;
  notes: string | null;
  modelIds?: number[];
}

export interface Block {
  id: number;
  name: string;
  lots: Lot[];
}

export interface Road {
  id: number;
  name: string;
  widthM: number;
  points: number[][];
  endRadiusM: number | null;
}

export interface Amenity {
  id: number;
  type: string;
  name: string;
  polygon: number[][];
}

export interface Project {
  id: number;
  name: string;
  description: string | null;
  blocks: Block[];
  roads?: Road[];
  amenities?: Amenity[];
}

export interface LotDetail extends Lot {
  block: { id: number; name: string };
  models: HouseModel[];
}

export class ApiError extends Error {}

/** True on the Netlify build: no server, everything runs on seed data in the browser. */
export const STATIC_DEMO = import.meta.env.VITE_STATIC === "1";

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  if (STATIC_DEMO) {
    const { demoApi } = await import("./demo");
    try {
      return (await demoApi(path, (rest.method ?? "GET").toUpperCase(), json, rest.body instanceof FormData ? rest.body : null)) as T;
    } catch (e: any) {
      throw new ApiError(e.message || "Request failed");
    }
  }
  const res = await fetch(path, {
    credentials: "include",
    ...rest,
    headers: json !== undefined ? { "Content-Type": "application/json", ...rest.headers } : rest.headers,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError((data as any).error || `Request failed (${res.status})`);
  return data as T;
}

export interface ProjectSummary {
  id: number;
  name: string;
}
export const fetchProjects = () => api<ProjectSummary[]>("/api/projects");
export const fetchProject = async (id?: number): Promise<Project> => {
  if (id == null) {
    const list = await fetchProjects();
    if (!list.length) throw new ApiError("No project found. Run the seed script.");
    id = list[0].id;
  }
  return api<Project>(`/api/projects/${id}`);
};
export const fetchLot = (id: number) => api<LotDetail>(`/api/lots/${id}`);

export const formatPrice = (n: number) => "₱" + Math.round(n).toLocaleString("en-US");

export interface InquiryRow {
  id: number;
  lotId: number;
  type: "inquiry" | "reservation";
  name: string;
  email: string;
  phone: string | null;
  message: string | null;
  status: "new" | "approved" | "rejected" | "handled";
  createdAt: string;
  lot: { lotNumber: string; status: Status; block: { name: string } };
}
