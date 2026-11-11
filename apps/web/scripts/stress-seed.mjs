// Builds a large fake project from the demo seed, for performance runs. Not used by the app.
// 5 streets x 2 sides x 25 lots = 250 lots by default.
export function stressSeed(seed, lotCount = 250) {
  const perSide = 25, streets = Math.ceil(lotCount / (perSide * 2));
  const W = 14.4, D = 26, GAP = 8;
  const hash = (n) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
  const blocks = [], lots = [], roads = [];
  let id = 1;
  const x0 = -(perSide * W) / 2;
  for (let s = 0; s < streets; s++) {
    const zr = (s - (streets - 1) / 2) * 76;
    roads.push({ id: s + 1, projectId: 1, name: `Street ${s + 1}`, widthM: 9, points: [[x0 - 16, zr], [0, zr], [-x0 + 6, zr]], endRadiusM: null });
    for (const side of [-1, 1]) {
      const blockId = blocks.length + 1;
      const letter = String.fromCharCode(65 + blocks.length);
      blocks.push({ id: blockId, projectId: 1, name: `Block ${letter}` });
      for (let i = 0; i < perSide && lots.length < lotCount; i++) {
        const a = x0 + i * W + 0.3, b = x0 + (i + 1) * W - 0.3;
        const zf = zr + side * GAP, zb = zr + side * (GAP + D);
        // first edge is the frontage (on the road)
        const polygon = side < 0 ? [[a, zf], [b, zf], [b, zb], [a, zb]] : [[b, zf], [a, zf], [a, zb], [b, zb]];
        const h = hash(id);
        lots.push({
          id, blockId, lotNumber: `${letter}-${String(i + 1).padStart(2, "0")}`, areaSqm: Math.round((b - a) * D * 10) / 10,
          price: 4000000 + Math.round(h * 40) * 100000, status: h < 0.5 ? "available" : h < 0.75 ? "reserved" : "sold",
          polygon, elevation: 0, notes: null, updatedAt: new Date(0).toISOString(), modelIds: [1 + (id % 3), 1 + ((id + 1) % 3)],
        });
        id++;
      }
    }
  }
  roads.push({ id: roads.length + 1, projectId: 1, name: "Link Road", widthM: 9, points: [[x0 - 16, -streets * 38 - 8], [x0 - 16, 0], [x0 - 16, streets * 38 + 8]], endRadiusM: null });
  return { ...seed, blocks, lots, roads, amenities: [], inquiries: [], audit: [] };
}
