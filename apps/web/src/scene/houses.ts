// Loading and normalising house models. Each GLB is fetched once with progress, checked, and turned into a
// few merged parts in real meters with the origin at the centre of the footprint on the ground.
// A file that is missing, broken or too heavy becomes a plain massing block, so the map never crashes on a bad upload.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { useStore } from "../store";
import { centroid, distToEdges, lotFacing, pointInPoly } from "./geo";
import { looksLikeGlass, registerWindow } from "./glow";
import { mirrorSky } from "./glass";

export interface HousePart { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[] }
/** Where a driveway or path meets the house: middle and front face in the house's own metres, and its width. */
export interface YardSpot { x: number; z: number; w: number }
export interface HouseAsset {
  url: string;
  /** optional hints a model can carry in its node extras: { yard: { drive, path } } */
  yard?: { drive?: YardSpot; path?: YardSpot };
  parts: HousePart[];
  /** width (x), height (y) and depth (z) in meters after normalising */
  size: THREE.Vector3;
  /** true when the real file could not be used and a block stands in for it */
  placeholder: boolean;
  warnings: string[];
}

/** Larger than the 50 MB the admin upload accepts, so this only stops files that got in some other way. */
export const MAX_BYTES = 60 * 1024 * 1024;
export const MAX_TRIANGLES = 1_500_000;
const SANE = [4, 40]; // a house footprint is between 4 m and 40 m across
export const SETBACK = 1.5; // meters kept clear between a house and the lot edge

let loader: GLTFLoader | null = null;
function gltfLoader() {
  if (loader) return loader;
  const draco = new DRACOLoader();
  draco.setDecoderPath(`${import.meta.env.BASE_URL}draco/`); // the decoder is only fetched if a model needs it
  loader = new GLTFLoader();
  loader.setDRACOLoader(draco);
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader;
}

async function download(url: string): Promise<ArrayBuffer> {
  const report = (loaded: number, total: number) => useStore.getState().setModelLoad(url, { loaded, total, done: false });
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new Error(`the file could not be downloaded (${res.status})`);
  const total = Number(res.headers.get("content-length")) || 0;
  if (total > MAX_BYTES) throw new Error(`the file is ${(total / 1048576).toFixed(0)} MB, over the ${MAX_BYTES / 1048576} MB limit`);
  report(0, total);
  if (!res.body) return res.arrayBuffer();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0, lastReport = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    if (loaded > MAX_BYTES) { reader.cancel().catch(() => {}); throw new Error(`the file is over the ${MAX_BYTES / 1048576} MB limit`); }
    if (loaded - lastReport > 65536) { lastReport = loaded; report(loaded, total); }
  }
  const out = new Uint8Array(loaded);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out.buffer;
}

/** Bake the scene graph into world-space geometry, merged by material. Plain coloured materials collapse into one part. */
function flatten(scene: THREE.Object3D): HousePart[] {
  scene.updateMatrixWorld(true);
  const plain: THREE.BufferGeometry[] = [];
  const byMaterial = new Map<string, { material: THREE.Material | THREE.Material[]; geometries: THREE.BufferGeometry[] }>();
  let plainDouble = false;
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry?.attributes?.position) return;
    const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    if (!g.attributes.normal) g.computeVertexNormals();
    const mat = mesh.material;
    const one = Array.isArray(mat) ? null : (mat as THREE.MeshStandardMaterial);
    const bakeable = one && !one.map && !one.normalMap && !one.emissiveMap && !one.roughnessMap && !one.metalnessMap && !one.alphaMap
      && !one.transparent && !one.vertexColors && (one.metalness ?? 0) < 0.25 && (one.roughness ?? 1) > 0.4 && one.color;
    if (bakeable) {
      // colour goes into the vertices so every plain material of the model shares one draw call
      const flat = g.index ? g.toNonIndexed() : g;
      for (const name of Object.keys(flat.attributes)) if (name !== "position" && name !== "normal") flat.deleteAttribute(name);
      const n = flat.attributes.position.count, col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) col.set([one.color.r, one.color.g, one.color.b], i * 3);
      flat.setAttribute("color", new THREE.BufferAttribute(col, 3));
      plain.push(flat);
      if (one.side === THREE.DoubleSide) plainDouble = true;
      return;
    }
    const key = Array.isArray(mat) ? `multi:${mesh.uuid}` : mat.uuid;
    if (!byMaterial.has(key)) byMaterial.set(key, { material: mat, geometries: [] });
    byMaterial.get(key)!.geometries.push(g);
  });
  const parts: HousePart[] = [];
  if (plain.length) {
    const merged = mergeGeometries(plain);
    if (merged) parts.push({ geometry: merged, material: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: plainDouble ? THREE.DoubleSide : THREE.FrontSide }) });
  }
  for (const { material, geometries } of byMaterial.values()) {
    for (const m of Array.isArray(material) ? material : [material]) {
      if (looksLikeGlass(m) && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial) { registerWindow(m as THREE.MeshStandardMaterial); mirrorSky(m as THREE.MeshStandardMaterial); }
    }
    let merged: THREE.BufferGeometry | null = null;
    if (geometries.length > 1 && !Array.isArray(material)) {
      // merging needs matching attributes: keep the ones every piece has
      const common = Object.keys(geometries[0].attributes).filter((a) => geometries.every((g) => g.attributes[a]));
      const same = geometries.map((g) => {
        const c = geometries.some((x) => !x.index) && g.index ? g.toNonIndexed() : g;
        for (const a of Object.keys(c.attributes)) if (!common.includes(a)) c.deleteAttribute(a);
        return c;
      });
      try { merged = mergeGeometries(same); } catch { merged = null; }
    }
    if (merged) parts.push({ geometry: merged, material });
    else for (const g of geometries) parts.push({ geometry: g, material });
  }
  return parts;
}

/** Guess the unit a model was drawn in from the size of its footprint, and return the factor to meters. */
function unitScale(across: number, warnings: string[]) {
  if (across >= SANE[0] && across <= SANE[1]) return 1;
  for (const [factor, unit] of [[0.01, "centimeters"], [0.001, "millimeters"], [0.0254, "inches"], [0.3048, "feet"]] as const) {
    const m = across * factor;
    if (across > SANE[1] && m >= SANE[0] && m <= SANE[1]) { warnings.push(`looks like it was drawn in ${unit}, scaled to meters`); return factor; }
  }
  // not a recognisable unit: bring it to the size of an ordinary house
  const s = 12 / across;
  warnings.push(`is ${across.toFixed(across < 1 ? 3 : 1)} units across, resized to 12 m`);
  return s;
}

function normalise(url: string, scene: THREE.Object3D): HouseAsset {
  const warnings: string[] = [];
  const parts = flatten(scene);
  if (!parts.length) throw new Error("the file has no meshes");
  const box = new THREE.Box3();
  let triangles = 0;
  for (const p of parts) {
    p.geometry.computeBoundingBox();
    box.union(p.geometry.boundingBox!);
    triangles += (p.geometry.index ? p.geometry.index.count : p.geometry.attributes.position.count) / 3;
  }
  if (triangles > MAX_TRIANGLES) throw new Error(`it has ${Math.round(triangles / 1000)}k triangles, over the ${MAX_TRIANGLES / 1000}k limit`);
  const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
  if (![size.x, size.y, size.z].every((n) => Number.isFinite(n)) || Math.max(size.x, size.z) <= 0) throw new Error("its size could not be read");
  const s = unitScale(Math.max(size.x, size.z), warnings);
  // origin to the centre of the footprint, base on the ground, then to meters
  const m = new THREE.Matrix4().makeScale(s, s, s).multiply(new THREE.Matrix4().makeTranslation(-centre.x, -box.min.y, -centre.z));
  for (const p of parts) { p.geometry.applyMatrix4(m); p.geometry.computeBoundingBox(); p.geometry.computeBoundingSphere(); }
  let yard: HouseAsset["yard"];
  scene.traverse((o) => { if (o.userData?.yard) yard = o.userData.yard; });
  const spot = (q?: YardSpot) => (q && [q.x, q.z, q.w].every(Number.isFinite) ? { x: (q.x - centre.x) * s, z: (q.z - centre.z) * s, w: q.w * s } : undefined);
  return { url, parts, yard: yard && { drive: spot(yard.drive), path: spot(yard.path) }, size: size.multiplyScalar(s), placeholder: false, warnings };
}

/** A plain block with a pitched roof, used when a model file cannot be shown. */
function massing(url: string, why: string): HouseAsset {
  const body = new THREE.BoxGeometry(9, 4.2, 10).translate(0, 2.1, 0).toNonIndexed();
  const roof = new THREE.CylinderGeometry(0, 7.4, 2.6, 4, 1).rotateY(Math.PI / 4).translate(0, 5.5, 0).toNonIndexed();
  for (const g of [body, roof]) g.deleteAttribute("uv");
  const geometry = mergeGeometries([body, roof])!;
  return {
    url, placeholder: true, warnings: [why], size: new THREE.Vector3(9, 6.8, 10),
    parts: [{ geometry, material: new THREE.MeshStandardMaterial({ color: "#eeece6", roughness: 0.9 }) }],
  };
}

const cache = new Map<string, Promise<HouseAsset>>();
const ready = new Map<string, HouseAsset>();

/** The normalised model if it has finished loading. */
export const houseIfLoaded = (url: string | null | undefined) => (url ? ready.get(url) : undefined);

/** Fetch, check and normalise a model once per URL. Never rejects: a bad file resolves to a massing block. */
export function loadHouse(url: string): Promise<HouseAsset> {
  let p = cache.get(url);
  if (p) return p;
  p = (async () => {
    let asset: HouseAsset;
    try {
      const buffer = await download(url);
      const head = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
      const magic = String.fromCharCode(...head);
      if (magic !== "glTF" && head[0] !== 0x7b) throw new Error("it is not a glTF or GLB file");
      const gltf = await new Promise<{ scene: THREE.Object3D }>((ok, fail) => gltfLoader().parse(buffer, THREE.LoaderUtils.extractUrlBase(url), ok as any, fail));
      asset = normalise(url, gltf.scene);
    } catch (e: any) {
      asset = massing(url, e?.message || "the file could not be read");
    }
    if (asset.warnings.length) console.warn(`House model ${url}: ${asset.warnings.join("; ")}.`);
    ready.set(url, asset);
    const bytes = useStore.getState().modelLoads[url];
    useStore.getState().setModelLoad(url, { loaded: bytes?.loaded ?? 1, total: bytes?.loaded ?? 1, done: true, error: asset.placeholder ? asset.warnings[0] : undefined, warnings: asset.warnings });
    return asset;
  })();
  cache.set(url, p);
  return p;
}

export interface Placement { x: number; z: number; rot: number; scale: number; fits: boolean }

/**
 * Where a house of the given footprint stands on a lot: facing the frontage, inside the setbacks, toward the back
 * of the lot so there is a front yard. If it is too big it is scaled down and `fits` is false.
 */
export function placeOnLot(poly: number[][], width: number, depth: number): Placement {
  const rot = lotFacing(poly);
  const [cx, cz] = centroid(poly);
  const fx = Math.sin(rot), fz = Math.cos(rot); // toward the road
  const rx = Math.cos(rot), rz = -Math.sin(rot);
  const ok = (x: number, z: number, s: number) => {
    const hw = (width / 2) * s, hd = (depth / 2) * s;
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const px = x + rx * u * hw + fx * v * hd, pz = z + rz * u * hw + fz * v * hd;
      if (!pointInPoly(px, pz, poly) || distToEdges(px, pz, poly) < SETBACK) return false;
    }
    return true;
  };
  for (let s = 1; s >= 0.4; s -= 0.05) {
    // try a little behind the centre first (front yard), then the centre, then a little forward
    for (const back of [2.5, 1.2, 0, -1.2]) {
      const x = cx - fx * back, z = cz - fz * back;
      if (ok(x, z, s)) return { x, z, rot, scale: s, fits: s > 0.99 };
    }
  }
  return { x: cx, z: cz, rot, scale: 0.4, fits: false };
}
