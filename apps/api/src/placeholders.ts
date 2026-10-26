// Generates the demo house models as GLB files from simple architectural parts
// (walls, gable roofs with overhang, windows with frames, doors, porch, garage, chimney),
// plus matching SVG thumbnails. Front of every house faces +z; origin is the centre of the footprint.
type V = [number, number, number];
type Tri = [V, V, V];

export type MatName = "wall" | "wall2" | "roof" | "trim" | "glass" | "door" | "base";
interface Mat { color: [number, number, number]; rough: number; metal?: number }
interface Palette { wall: string; wall2: string; roof: string; trim: string; door: string }

const hex = (h: string): [number, number, number] => {
  const n = parseInt(h.slice(1), 16);
  // glTF base colors are linear
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.pow(c / 255, 2.2)) as [number, number, number];
};

class Builder {
  tris: Record<MatName, Tri[]> = { wall: [], wall2: [], roof: [], trim: [], glass: [], door: [], base: [] };
  quad(m: MatName, a: V, b: V, c: V, d: V) {
    this.tris[m].push([a, b, c], [a, c, d]);
  }
  box(m: MatName, cx: number, y0: number, cz: number, w: number, h: number, d: number) {
    const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2, y1 = y0 + h;
    this.quad(m, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
    this.quad(m, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
    this.quad(m, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]);
    this.quad(m, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    this.quad(m, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
    this.quad(m, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
  }
  /** Gable roof, ridge along x, with overhang o and slab thickness t; gable ends filled with wall material. */
  gable(cx: number, y: number, cz: number, w: number, d: number, rise: number, o = 0.6, t = 0.18, gableMat: MatName = "wall") {
    const x0 = cx - w / 2 - o, x1 = cx + w / 2 + o, zf = cz + d / 2 + o, zb = cz - d / 2 - o, top = y + rise + t, eave = y - (rise / (d / 2)) * o;
    // two roof planes (top surface) and their underside
    this.quad("roof", [x0, eave + t, zf], [x1, eave + t, zf], [x1, top, cz], [x0, top, cz]);
    this.quad("roof", [x1, eave + t, zb], [x0, eave + t, zb], [x0, top, cz], [x1, top, cz]);
    this.quad("trim", [x1, eave, zf], [x0, eave, zf], [x0, top - t, cz], [x1, top - t, cz]);
    this.quad("trim", [x0, eave, zb], [x1, eave, zb], [x1, top - t, cz], [x0, top - t, cz]);
    // fascia edges
    this.quad("trim", [x0, eave, zf], [x1, eave, zf], [x1, eave + t, zf], [x0, eave + t, zf]);
    this.quad("trim", [x1, eave, zb], [x0, eave, zb], [x0, eave + t, zb], [x1, eave + t, zb]);
    for (const x of [x0, x1]) {
      const s = x === x0 ? -1 : 1;
      const tri = (a: V, b: V, c: V): Tri => (s > 0 ? [a, b, c] : [a, c, b]);
      this.tris.trim.push(tri([x, eave, zf], [x, eave, zb], [x, top - t, cz]));
    }
    // gable wall triangles
    const gx0 = cx - w / 2, gx1 = cx + w / 2, gzf = cz + d / 2, gzb = cz - d / 2;
    this.tris[gableMat].push([[gx1, y, gzf], [gx1, y, gzb], [gx1, y + rise, cz]]);
    this.tris[gableMat].push([[gx0, y, gzb], [gx0, y, gzf], [gx0, y + rise, cz]]);
  }
  /** Window on the front (+z) face at depth z, centred at x, sill at y. */
  windowZ(x: number, y: number, z: number, w: number, h: number, dir = 1) {
    const f = 0.08;
    this.box("trim", x, y - 0.06, z + dir * 0.06, w + 0.3, 0.1, 0.16); // sill
    this.box("trim", x, y, z + dir * 0.02, w + f * 2, h + f * 2, 0.06); // frame
    this.box("glass", x, y + f, z + dir * 0.055, w, h - 0.02, 0.02);
    this.box("trim", x, y + h / 2, z + dir * 0.07, 0.05, h, 0.02); // mullion
  }
  /** Window on a side (x) face. */
  windowX(x: number, y: number, z: number, w: number, h: number, dir = 1) {
    const f = 0.08;
    this.box("trim", x + dir * 0.02, y, z, 0.06, h + f * 2, w + f * 2);
    this.box("glass", x + dir * 0.055, y + f, z, 0.02, h - 0.02, w);
  }
  door(x: number, z: number, w = 1.0, h = 2.2) {
    this.box("trim", x, 0, z + 0.02, w + 0.2, h + 0.1, 0.06);
    this.box("door", x, 0, z + 0.05, w, h, 0.04);
  }
}

function toGlb(b: Builder, mats: Record<MatName, Mat>): Buffer {
  const names = (Object.keys(b.tris) as MatName[]).filter((k) => b.tris[k].length);
  const bin: Buffer[] = [];
  const views: any[] = [], accessors: any[] = [], prims: any[] = [];
  let offset = 0;
  const push = (buf: Buffer, target: number) => {
    if (buf.length % 4) buf = Buffer.concat([buf, Buffer.alloc(4 - (buf.length % 4))]);
    views.push({ buffer: 0, byteOffset: offset, byteLength: buf.length, target });
    bin.push(buf);
    offset += buf.length;
    return views.length - 1;
  };
  names.forEach((m, mi) => {
    const pos: number[] = [], nor: number[] = [];
    for (const [a, bb, c] of b.tris[m]) {
      const u = [bb[0] - a[0], bb[1] - a[1], bb[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const l = Math.hypot(n[0], n[1], n[2]) || 1;
      n = n.map((x) => x / l);
      for (const p of [a, bb, c]) { pos.push(...p); nor.push(...n); }
    }
    const count = pos.length / 3;
    const min = [0, 1, 2].map((k) => Math.min(...pos.filter((_, j) => j % 3 === k)));
    const max = [0, 1, 2].map((k) => Math.max(...pos.filter((_, j) => j % 3 === k)));
    accessors.push({ bufferView: push(Buffer.from(new Float32Array(pos).buffer), 34962), componentType: 5126, count, type: "VEC3", min, max });
    accessors.push({ bufferView: push(Buffer.from(new Float32Array(nor).buffer), 34962), componentType: 5126, count, type: "VEC3" });
    prims.push({ attributes: { POSITION: mi * 2, NORMAL: mi * 2 + 1 }, material: mi });
  });
  const binBuf = Buffer.concat(bin);
  const json = {
    asset: { version: "2.0", generator: "lot-selector-demo-houses" },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: "house" }], meshes: [{ primitives: prims }],
    materials: names.map((m) => ({ name: m, doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [...mats[m].color, 1], metallicFactor: mats[m].metal ?? 0, roughnessFactor: mats[m].rough } })),
    accessors, bufferViews: views, buffers: [{ byteLength: binBuf.length }],
  };
  let jb = Buffer.from(JSON.stringify(json));
  if (jb.length % 4) jb = Buffer.concat([jb, Buffer.alloc(4 - (jb.length % 4), 0x20)]);
  const head = Buffer.alloc(12);
  head.write("glTF", 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + jb.length + 8 + binBuf.length, 8);
  const jh = Buffer.alloc(8); jh.writeUInt32LE(jb.length, 0); jh.write("JSON", 4);
  const bh = Buffer.alloc(8); bh.writeUInt32LE(binBuf.length, 0); bh.write("BIN\0", 4);
  return Buffer.concat([head, jh, jb, bh, binBuf]);
}

const matsFor = (p: Palette): Record<MatName, Mat> => ({
  wall: { color: hex(p.wall), rough: 0.9 }, wall2: { color: hex(p.wall2), rough: 0.85 }, roof: { color: hex(p.roof), rough: 0.75 },
  trim: { color: hex(p.trim), rough: 0.6 }, glass: { color: hex("#2c3e4a"), rough: 0.08, metal: 0.4 }, door: { color: hex(p.door), rough: 0.6 },
  base: { color: hex("#9a958c"), rough: 1 },
});

export type HouseKind = "cottage" | "family" | "villa";

export function makeHouseGlb(kind: HouseKind, p: Palette): Buffer {
  const b = new Builder();
  if (kind === "cottage") {
    const W = 8, D = 8, H = 2.9;
    b.box("base", 0, 0, 0, W + 0.2, 0.3, D + 0.2);
    b.box("wall", 0, 0.3, 0, W, H, D);
    b.gable(0, 0.3 + H, 0, W, D, 2.4, 0.55);
    b.door(-1.6, D / 2, 1.0, 2.25);
    b.windowZ(1.6, 1.15, D / 2, 1.8, 1.3);
    b.windowZ(-2.9, 1.15, D / 2, 0.9, 1.3);
    for (const z of [-2, 1.5]) { b.windowX(W / 2, 1.15, z, 1.4, 1.2, 1); b.windowX(-W / 2, 1.15, z, 1.4, 1.2, -1); }
    b.windowZ(0, 1.15, -D / 2, 1.6, 1.2, -1);
    // front porch: slab, two posts, small shed roof
    b.box("base", -1.6, 0, D / 2 + 0.9, 3.2, 0.25, 1.8);
    for (const x of [-3, -0.2]) b.box("trim", x, 0.25, D / 2 + 1.6, 0.16, 2.4, 0.16);
    b.box("roof", -1.6, 2.65, D / 2 + 0.9, 3.5, 0.14, 2.1);
    b.box("wall2", 2.4, 3.6, -1.2, 0.7, 2.2, 0.7); // chimney
  } else if (kind === "family") {
    const W = 9, D = 9, H = 2.9;
    b.box("base", 0, 0, 0, W + 0.2, 0.3, D + 0.2);
    b.box("wall", 0, 0.3, 0, W, H, D);
    b.box("wall2", 0, 0.3 + H, 0, W, H, D);
    b.box("trim", 0, 0.3 + H - 0.1, D / 2 + 0.05, W + 0.1, 0.2, 0.12); // floor band
    b.gable(0, 0.3 + H * 2, 0, W, D, 2.8, 0.6, 0.18, "wall2");
    b.door(-2.6, D / 2, 1.1, 2.3);
    b.windowZ(0.4, 1.0, D / 2, 2.6, 1.5);
    b.windowZ(3.2, 1.0, D / 2, 1.1, 1.5);
    for (const x of [-2.8, 0, 2.8]) b.windowZ(x, H + 1.2, D / 2, 1.3, 1.3);
    for (const z of [-2.2, 2.0]) { b.windowX(W / 2, 1.1, z, 1.3, 1.3, 1); b.windowX(W / 2, H + 1.2, z, 1.2, 1.2, 1); b.windowX(-W / 2, H + 1.2, z, 1.2, 1.2, -1); }
    for (const x of [-2.5, 2.5]) b.windowZ(x, 1.1, -D / 2, 1.4, 1.3, -1);
    // attached garage on the left with its own low gable and a garage door
    const gx = -W / 2 - 2.0;
    b.box("base", gx, 0, 0.6, 4.2, 0.15, 7.6);
    b.box("wall", gx, 0.15, 0.6, 4.0, 2.7, 7.4);
    b.gable(gx, 2.85, 0.6, 4.0, 7.4, 1.4, 0.4);
    b.box("trim", gx, 0.15, 0.6 + 3.7 + 0.02, 3.2, 2.3, 0.06);
    b.box("wall2", gx, 0.2, 0.6 + 3.7 + 0.05, 3.0, 2.2, 0.04);
    for (let y = 0.7; y < 2.4; y += 0.55) b.box("trim", gx, y, 0.6 + 3.7 + 0.08, 3.0, 0.04, 0.02);
    b.box("base", -2.6, 0, D / 2 + 0.7, 2.4, 0.2, 1.4); // front step
  } else {
    // L-shaped two-storey villa with a single-storey wing and a covered terrace
    const W = 11, D = 9, H = 3.1;
    b.box("base", 0, 0, -1, W + 0.3, 0.35, D + 0.3);
    b.box("wall", 0, 0.35, -1, W, H, D);
    b.box("wall", 0, 0.35 + H, -1, W, H, D);
    b.box("trim", 0, 0.35 + H - 0.12, -1 + D / 2 + 0.06, W + 0.12, 0.24, 0.14);
    b.gable(0, 0.35 + H * 2, -1, W, D, 3.0, 0.7);
    const wx = W / 2 - 2.5, wz = -1 + D / 2 + 3; // wing projecting toward the street on the right
    b.box("base", wx, 0, wz, 5.3, 0.35, 6.3);
    b.box("wall2", wx, 0.35, wz, 5, H, 6);
    b.box("roof", wx, 0.35 + H, wz, 5.6, 0.25, 6.6); // flat roof wing with parapet look
    b.box("trim", wx, 0.35 + H + 0.25, wz, 5.6, 0.12, 6.6);
    b.windowZ(wx, 0.9, wz + 3, 3.4, 1.9);
    b.windowX(wx + 2.5, 1.0, wz, 2.6, 1.7, 1);
    b.door(-1.5, -1 + D / 2, 1.3, 2.5);
    b.windowZ(-4.0, 1.0, -1 + D / 2, 1.6, 1.8);
    for (const x of [-4, -1.5, 1.2]) b.windowZ(x, H + 1.0, -1 + D / 2, 1.5, 1.6);
    b.windowZ(3.6, H + 1.0, -1 + D / 2, 2.4, 1.6);
    for (const z of [-4, 0.5]) { b.windowX(-W / 2, 1.0, z, 1.6, 1.6, -1); b.windowX(-W / 2, H + 1.0, z, 1.6, 1.6, -1); b.windowX(W / 2, H + 1.0, z - 0.8, 1.6, 1.6, 1); }
    for (const x of [-3.5, 0, 3.5]) { b.windowZ(x, 1.0, -1 - D / 2, 1.8, 1.8, -1); b.windowZ(x, H + 1.0, -1 - D / 2, 1.6, 1.6, -1); }
    // entrance canopy on posts
    b.box("base", -2.2, 0, -1 + D / 2 + 1.3, 4.4, 0.3, 2.6);
    for (const x of [-4.1, -0.4]) b.box("trim", x, 0.3, -1 + D / 2 + 2.4, 0.22, 2.9, 0.22);
    b.box("roof", -2.2, 3.2, -1 + D / 2 + 1.3, 4.8, 0.22, 3.0);
    b.box("wall2", -3.8, 0.35 + H * 2 + 1.2, -2.5, 0.8, 2.6, 0.8); // chimney
  }
  return toGlb(b, matsFor(p));
}

export function makeThumbSvg(kind: HouseKind, label: string, p: Palette): string {
  const body =
    kind === "cottage"
      ? `<rect x="58" y="70" width="84" height="44" fill="${p.wall}"/><polygon points="50,72 100,38 150,72" fill="${p.roof}"/><rect x="70" y="84" width="14" height="30" fill="${p.door}"/><rect x="104" y="84" width="26" height="16" fill="#2c3e4a"/><rect x="40" y="96" width="34" height="4" fill="${p.roof}"/>`
      : kind === "family"
        ? `<rect x="78" y="50" width="76" height="64" fill="${p.wall}"/><rect x="78" y="50" width="76" height="32" fill="${p.wall2}"/><polygon points="72,52 116,26 160,52" fill="${p.roof}"/><rect x="40" y="80" width="38" height="34" fill="${p.wall}"/><polygon points="36,82 59,68 82,82" fill="${p.roof}"/><rect x="46" y="90" width="26" height="24" fill="${p.wall2}"/><rect x="86" y="58" width="14" height="14" fill="#2c3e4a"/><rect x="110" y="58" width="14" height="14" fill="#2c3e4a"/><rect x="132" y="58" width="14" height="14" fill="#2c3e4a"/><rect x="84" y="88" width="14" height="26" fill="${p.door}"/><rect x="108" y="90" width="38" height="16" fill="#2c3e4a"/>`
        : `<rect x="44" y="48" width="86" height="66" fill="${p.wall}"/><polygon points="38,50 87,24 136,50" fill="${p.roof}"/><rect x="118" y="76" width="44" height="38" fill="${p.wall2}"/><rect x="116" y="72" width="48" height="5" fill="${p.trim}"/><rect x="126" y="86" width="30" height="18" fill="#2c3e4a"/><rect x="52" y="58" width="14" height="16" fill="#2c3e4a"/><rect x="76" y="58" width="14" height="16" fill="#2c3e4a"/><rect x="100" y="58" width="14" height="16" fill="#2c3e4a"/><rect x="70" y="88" width="14" height="26" fill="${p.door}"/><rect x="52" y="90" width="12" height="16" fill="#2c3e4a"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 140"><rect width="200" height="140" fill="#efeee9"/><rect y="114" width="200" height="26" fill="#c9d3bf"/>${body}<text x="10" y="132" font-family="ui-monospace,monospace" font-size="9" letter-spacing="1" fill="#5b6560">${label.toUpperCase()}</text></svg>`;
}
