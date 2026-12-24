// The three demo houses: what the catalogue says about them, their colours, and the files drawn from both.
import fs from "node:fs";
import path from "node:path";
import { makeHouseGlb, makeThumbSvg } from "./placeholders.js";

export const DEMO_HOUSES = [
  { kind: "cottage" as const, name: "Cottage", area: 64, bed: 2, bath: 1, desc: "Single-storey starter home with a front porch and a chimney.", pal: { wall: "#efe6d2", wall2: "#d9c9a8", roof: "#8e4b3a", trim: "#fbfaf6", door: "#5b3a29" } },
  { kind: "family" as const, name: "Family Two-Storey", area: 162, bed: 3, bath: 2, desc: "Two storeys with an attached single garage and three bedrooms upstairs.", pal: { wall: "#e9ecee", wall2: "#c9d2d6", roof: "#3d4652", trim: "#ffffff", door: "#2f4a5c" } },
  { kind: "villa" as const, name: "Grand Villa", area: 228, bed: 4, bath: 3, desc: "L-shaped two-storey villa with a flat-roofed living wing and a covered entrance.", pal: { wall: "#f4f3ef", wall2: "#cfc6b5", roof: "#455c4f", trim: "#ffffff", door: "#6b4a33" } },
];

/** Writes the model and picture of every demo house into an uploads folder. Other files there are left alone. */
export function writeDemoHouses(uploads: string) {
  for (const dir of ["models", "thumbs"]) fs.mkdirSync(path.join(uploads, dir), { recursive: true });
  for (const d of DEMO_HOUSES) {
    fs.writeFileSync(path.join(uploads, "models", `${d.kind}.glb`), makeHouseGlb(d.kind, d.pal));
    fs.writeFileSync(path.join(uploads, "thumbs", `${d.kind}.svg`), makeThumbSvg(d.kind, d.name, d.pal));
  }
}
