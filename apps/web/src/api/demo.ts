// In-browser stand-in for the Express API, used on static hosts (Netlify) where there is no server or MySQL.
// Reads the starting data from /demo/seed.json and keeps every change in this browser's localStorage.
// Switched on with VITE_DEMO=true at build time. Visitors never share data and nothing leaves the browser.

const KEY = "lotselector-demo-v1";
const SESSION = "lotselector-demo-session";

type Row = Record<string, any>;
interface DB {
  projects: Row[]; blocks: Row[]; lots: Row[]; roads: Row[]; amenities: Row[];
  houseModels: Row[]; users: Row[]; inquiries: Row[]; audit: Row[];
}

export class DemoError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

let cache: DB | null = null;
async function load(): Promise<DB> {
  if (cache) return cache;
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) return (cache = JSON.parse(saved));
  } catch { /* fall through to the seed */ }
  const res = await fetch("/demo/seed.json");
  if (!res.ok) throw new DemoError("Demo data is missing.", 500);
  return (cache = await res.json());
}
function save(db: DB) {
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* storage full or blocked: changes last until reload */ }
}
const nextId = (rows: Row[]) => rows.reduce((m, r) => Math.max(m, r.id), 0) + 1;
const nowIso = () => new Date().toISOString();

/** Forget every change made in this browser and start again from the seed. */
export function resetDemo() {
  localStorage.removeItem(KEY);
  localStorage.removeItem(SESSION);
  cache = null;
}

type User = { id: number; email: string; role: "admin" | "staff" };
const session = (): User | null => { try { return JSON.parse(localStorage.getItem(SESSION) || "null"); } catch { return null; } };
const need = (): User => session() ?? (() => { throw new DemoError("Not authenticated", 401); })();
const needAdmin = (): User => { const u = need(); if (u.role !== "admin") throw new DemoError("Admin role required", 403); return u; };

function audit(db: DB, action: string, entity: string, entityId?: number | null, detail?: unknown) {
  db.audit.unshift({ id: nextId(db.audit), userEmail: session()?.email ?? "anonymous", action, entity, entityId: entityId ?? null, detail: detail === undefined ? null : JSON.stringify(detail), createdAt: nowIso() });
  db.audit.length = Math.min(db.audit.length, 300);
}

function lotBody(b: any) {
  const polygon = b.polygon;
  if (!Array.isArray(polygon) || polygon.length < 3 || !polygon.every((p: any) => Array.isArray(p) && p.length === 2 && p.every((n: any) => Number.isFinite(Number(n))))) {
    throw new DemoError("polygon must be an array of at least 3 [x,z] points");
  }
  return {
    blockId: Number(b.blockId), lotNumber: String(b.lotNumber ?? "").trim(), areaSqm: Number(b.areaSqm), price: Number(b.price),
    status: ["available", "reserved", "sold"].includes(b.status) ? b.status : "available",
    polygon: polygon.map((p: any) => [Number(p[0]), Number(p[1])]), elevation: Number(b.elevation ?? 0), notes: b.notes ? String(b.notes) : null,
  };
}
function setModels(db: DB, lot: Row, ids: unknown) {
  if (Array.isArray(ids)) lot.modelIds = [...new Set(ids.map(Number))].filter((n) => Number.isFinite(n) && db.houseModels.some((m) => m.id === n));
}
const dropLots = (db: DB, pred: (l: Row) => boolean) => {
  const gone = new Set(db.lots.filter(pred).map((l) => l.id));
  db.lots = db.lots.filter((l) => !gone.has(l.id));
  db.inquiries = db.inquiries.filter((i) => !gone.has(i.lotId));
};
const lotOut = (l: Row) => ({ ...l });

function fileToDataUrl(f: File, maxBytes: number): Promise<string> {
  if (f.size > maxBytes) return Promise.resolve(URL.createObjectURL(f)); // too big to store: lasts until the tab closes
  return new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => fail(r.error); r.readAsDataURL(f); });
}
async function modelFields(db: DB, body: any, old?: Row) {
  const fd = body as FormData;
  const text = (k: string) => String(fd.get(k) ?? "");
  const out: Row = {
    name: text("name").trim(), description: text("description") || null,
    floorAreaSqm: Number(text("floorAreaSqm")) || 0, bedrooms: Number(text("bedrooms")) || 0, bathrooms: Number(text("bathrooms")) || 0,
  };
  if (!out.name) throw new DemoError("Name is required");
  const glb = fd.get("glb"), thumb = fd.get("thumbnail");
  if (glb instanceof File && glb.size) {
    const head = new TextDecoder().decode(new Uint8Array(await glb.slice(0, 4).arrayBuffer()));
    if (head !== "glTF") throw new DemoError("The 3D file is not a valid .glb");
    out.glbUrl = await fileToDataUrl(glb, 3_000_000);
  } else if (!old) out.glbUrl = null;
  if (thumb instanceof File && thumb.size) out.thumbnailUrl = await fileToDataUrl(thumb, 1_000_000);
  else if (!old) out.thumbnailUrl = null;
  void db;
  return out;
}

export async function demoApi(path: string, method: string, body: any): Promise<any> {
  const db = await load();
  const url = new URL(path, "http://demo");
  const p = url.pathname.replace(/\/+$/, "");
  const q = url.searchParams;
  const m = (re: RegExp) => p.match(re);
  let hit: RegExpMatchArray | null;
  const done = <T,>(v: T): T => { save(db); return v; };

  // ---- auth
  if (p === "/api/auth/login" && method === "POST") {
    const u = db.users.find((x) => x.email === String(body?.email ?? ""));
    if (!u || u.password !== String(body?.password ?? "")) throw new DemoError("Invalid email or password", 401);
    const me: User = { id: u.id, email: u.email, role: u.role };
    localStorage.setItem(SESSION, JSON.stringify(me));
    return me;
  }
  if (p === "/api/auth/logout" && method === "POST") { localStorage.removeItem(SESSION); return { ok: true }; }
  if (p === "/api/auth/me") return need();

  // ---- public reads
  if (p === "/api/projects" && method === "GET") return db.projects.map((x) => ({ id: x.id, name: x.name }));
  if ((hit = m(/^\/api\/projects\/(\d+)$/)) && method === "GET") {
    const proj = db.projects.find((x) => x.id === Number(hit![1]));
    if (!proj) throw new DemoError("Project not found", 404);
    return {
      ...proj,
      roads: db.roads.filter((r) => r.projectId === proj.id),
      amenities: db.amenities.filter((a) => a.projectId === proj.id),
      blocks: db.blocks.filter((b) => b.projectId === proj.id).map((b) => ({ ...b, lots: db.lots.filter((l) => l.blockId === b.id).map(lotOut) })),
    };
  }
  if ((hit = m(/^\/api\/lots\/(\d+)$/)) && method === "GET") {
    const l = db.lots.find((x) => x.id === Number(hit![1]));
    if (!l) throw new DemoError("Lot not found", 404);
    const b = db.blocks.find((x) => x.id === l.blockId)!;
    return { ...lotOut(l), block: { id: b.id, name: b.name }, models: (l.modelIds ?? []).map((id: number) => db.houseModels.find((x) => x.id === id)).filter(Boolean) };
  }
  if (p === "/api/house-models" && method === "GET") return db.houseModels;
  if ((hit = m(/^\/api\/house-models\/(\d+)$/)) && method === "GET") {
    const x = db.houseModels.find((r) => r.id === Number(hit![1]));
    if (!x) throw new DemoError("Model not found", 404);
    return x;
  }

  // ---- public inquiry form
  if (p === "/api/inquiries" && method === "POST") {
    const name = String(body?.name ?? "").trim(), email = String(body?.email ?? "").trim();
    if (!name || !/^\S+@\S+\.\S+$/.test(email)) throw new DemoError("Name and a valid email are required");
    const lot = db.lots.find((l) => l.id === Number(body?.lotId));
    if (!lot) throw new DemoError("Lot not found", 404);
    const type = body?.type === "reservation" ? "reservation" : "inquiry";
    if (type === "reservation" && lot.status !== "available") throw new DemoError("This lot is not available to reserve");
    const row = { id: nextId(db.inquiries), lotId: lot.id, type, name: name.slice(0, 120), email: email.slice(0, 160), phone: body?.phone ? String(body.phone).slice(0, 40) : null, message: body?.message ? String(body.message).slice(0, 2000) : null, status: "new", createdAt: nowIso() };
    db.inquiries.push(row);
    return done({ id: row.id });
  }

  // ---- everything below needs a signed-in user
  const me = need();
  void me;

  if (p === "/api/inquiries" && method === "GET") {
    const status = q.get("status");
    return db.inquiries.filter((i) => !status || i.status === status).sort((a, b) => b.id - a.id).slice(0, 500).map((i) => {
      const l = db.lots.find((x) => x.id === i.lotId);
      const b = l && db.blocks.find((x) => x.id === l.blockId);
      return { ...i, lot: { lotNumber: l?.lotNumber ?? "?", status: l?.status ?? "sold", block: { name: b?.name ?? "?" } } };
    });
  }
  if ((hit = m(/^\/api\/inquiries\/(\d+)$/))) {
    const id = Number(hit[1]);
    const inq = db.inquiries.find((i) => i.id === id);
    if (!inq) throw new DemoError("Not found", 404);
    if (method === "PATCH") {
      const status = body?.status;
      if (!["new", "approved", "rejected", "handled"].includes(status)) throw new DemoError("Invalid status");
      inq.status = status;
      const lot = db.lots.find((l) => l.id === inq.lotId);
      if (status === "approved" && inq.type === "reservation" && lot?.status === "available") {
        lot.status = "reserved"; lot.updatedAt = nowIso();
        audit(db, "status", "lot", lot.id, { from: "available", to: "reserved", via: `inquiry ${id}` });
      }
      audit(db, "update", "inquiry", id, { status });
      return done(inq);
    }
    if (method === "DELETE") { db.inquiries = db.inquiries.filter((i) => i.id !== id); audit(db, "delete", "inquiry", id); return done({ ok: true }); }
  }

  // ---- lots
  if (p === "/api/lots" && method === "POST") {
    const data = lotBody(body);
    const lot = { id: nextId(db.lots), ...data, updatedAt: nowIso(), modelIds: [] as number[] };
    setModels(db, lot, body.modelIds);
    db.lots.push(lot);
    audit(db, "create", "lot", lot.id, { lotNumber: lot.lotNumber });
    return done(lotOut(lot));
  }
  if ((hit = m(/^\/api\/lots\/(\d+)$/))) {
    const lot = db.lots.find((l) => l.id === Number(hit![1]));
    if (!lot) throw new DemoError("Lot not found", 404);
    if (method === "PUT") {
      Object.assign(lot, lotBody(body), { updatedAt: nowIso() });
      setModels(db, lot, body.modelIds);
      audit(db, "update", "lot", lot.id, { lotNumber: lot.lotNumber });
      return done(lotOut(lot));
    }
    if (method === "DELETE") {
      needAdmin();
      dropLots(db, (l) => l.id === lot.id);
      audit(db, "delete", "lot", lot.id, { lotNumber: lot.lotNumber });
      return done({ ok: true });
    }
  }
  if ((hit = m(/^\/api\/lots\/(\d+)\/status$/)) && method === "PATCH") {
    const lot = db.lots.find((l) => l.id === Number(hit![1]));
    if (!lot) throw new DemoError("Lot not found", 404);
    if (!["available", "reserved", "sold"].includes(body?.status)) throw new DemoError("Invalid status");
    lot.status = body.status; lot.updatedAt = nowIso();
    audit(db, "status", "lot", lot.id, { lotNumber: lot.lotNumber, to: lot.status });
    return done(lotOut(lot));
  }

  // ---- house models
  if (p === "/api/house-models" && method === "POST") {
    const row: Row = { id: nextId(db.houseModels), ...(await modelFields(db, body)) };
    db.houseModels.push(row);
    audit(db, "create", "house_model", row.id, { name: row.name });
    return done(row);
  }
  if ((hit = m(/^\/api\/house-models\/(\d+)$/))) {
    const id = Number(hit[1]);
    const row = db.houseModels.find((r) => r.id === id);
    if (!row) throw new DemoError("Model not found", 404);
    if (method === "PUT") { Object.assign(row, await modelFields(db, body, row)); audit(db, "update", "house_model", id, { name: row.name }); return done(row); }
    if (method === "DELETE") {
      needAdmin();
      db.houseModels = db.houseModels.filter((r) => r.id !== id);
      db.lots.forEach((l) => { l.modelIds = (l.modelIds ?? []).filter((x: number) => x !== id); });
      audit(db, "delete", "house_model", id, { name: row.name });
      return done({ ok: true });
    }
  }

  // ---- admin
  if (p === "/api/admin/stats") {
    const pid = q.get("projectId") ? Number(q.get("projectId")) : null;
    const blockIds = new Set(db.blocks.filter((b) => !pid || b.projectId === pid).map((b) => b.id));
    const lots = db.lots.filter((l) => blockIds.has(l.blockId));
    const by = (s: string) => lots.filter((l) => l.status === s);
    const sum = (a: Row[]) => a.reduce((t, l) => t + l.price, 0);
    return {
      totalLots: lots.length, available: by("available").length, reserved: by("reserved").length, sold: by("sold").length,
      soldValue: sum(by("sold")), reservedValue: sum(by("reserved")), availableValue: sum(by("available")),
      totalArea: lots.reduce((t, l) => t + l.areaSqm, 0), newInquiries: db.inquiries.filter((i) => i.status === "new").length,
    };
  }
  if (p === "/api/admin/audit") { needAdmin(); return db.audit; }

  if (p === "/api/admin/projects" && method === "POST") {
    needAdmin();
    const name = String(body?.name ?? "").trim();
    if (!name) throw new DemoError("Name is required");
    const row = { id: nextId(db.projects), name, description: body.description || null, siteModelUrl: null, createdAt: nowIso() };
    db.projects.push(row); audit(db, "create", "project", row.id, { name });
    return done(row);
  }
  if ((hit = m(/^\/api\/admin\/projects\/(\d+)$/))) {
    needAdmin();
    const id = Number(hit[1]);
    const row = db.projects.find((r) => r.id === id);
    if (!row) throw new DemoError("Project not found", 404);
    if (method === "PUT") {
      const name = String(body?.name ?? "").trim();
      if (!name) throw new DemoError("Name is required");
      Object.assign(row, { name, description: body.description || null }); audit(db, "update", "project", id, { name });
      return done(row);
    }
    if (method === "DELETE") {
      const blockIds = new Set(db.blocks.filter((b) => b.projectId === id).map((b) => b.id));
      dropLots(db, (l) => blockIds.has(l.blockId));
      db.blocks = db.blocks.filter((b) => b.projectId !== id);
      db.roads = db.roads.filter((r) => r.projectId !== id);
      db.amenities = db.amenities.filter((a) => a.projectId !== id);
      db.projects = db.projects.filter((r) => r.id !== id);
      audit(db, "delete", "project", id);
      return done({ ok: true });
    }
  }
  if (p === "/api/admin/blocks" && method === "POST") {
    needAdmin();
    const name = String(body?.name ?? "").trim();
    if (!name) throw new DemoError("Name is required");
    const row = { id: nextId(db.blocks), name, projectId: Number(body.projectId) };
    db.blocks.push(row); audit(db, "create", "block", row.id, { name });
    return done(row);
  }
  if ((hit = m(/^\/api\/admin\/blocks\/(\d+)$/))) {
    needAdmin();
    const id = Number(hit[1]);
    const row = db.blocks.find((r) => r.id === id);
    if (!row) throw new DemoError("Block not found", 404);
    if (method === "PUT") { row.name = String(body?.name ?? "").trim(); audit(db, "update", "block", id, { name: row.name }); return done(row); }
    if (method === "DELETE") {
      dropLots(db, (l) => l.blockId === id);
      db.blocks = db.blocks.filter((b) => b.id !== id);
      audit(db, "delete", "block", id);
      return done({ ok: true });
    }
  }

  const safe = (u: Row) => ({ id: u.id, email: u.email, role: u.role });
  if (p === "/api/admin/users" && method === "GET") { needAdmin(); return db.users.map(safe); }
  if (p === "/api/admin/users" && method === "POST") {
    needAdmin();
    const { email, password, role } = body ?? {};
    if (!/^\S+@\S+\.\S+$/.test(String(email))) throw new DemoError("Valid email required");
    if (String(password ?? "").length < 8) throw new DemoError("Password must be at least 8 characters");
    if (db.users.some((u) => u.email === String(email))) throw new DemoError("Email already exists", 409);
    const row = { id: nextId(db.users), email: String(email), password: String(password), role: role === "staff" ? "staff" : "admin" };
    db.users.push(row); audit(db, "create", "user", row.id, { email: row.email, role: row.role });
    return done(safe(row));
  }
  if ((hit = m(/^\/api\/admin\/users\/(\d+)$/))) {
    needAdmin();
    const id = Number(hit[1]);
    const row = db.users.find((u) => u.id === id);
    if (!row) throw new DemoError("User not found", 404);
    if (method === "PUT") {
      const role = body?.role ? (body.role === "staff" ? "staff" : "admin") : undefined;
      if (body?.password && String(body.password).length < 8) throw new DemoError("Password must be at least 8 characters");
      if (id === need().id && role === "staff") throw new DemoError("You cannot demote yourself");
      if (role) row.role = role;
      if (body?.password) row.password = String(body.password);
      audit(db, "update", "user", id, { role, passwordChanged: !!body?.password });
      return done(safe(row));
    }
    if (method === "DELETE") {
      if (id === need().id) throw new DemoError("You cannot delete yourself");
      db.users = db.users.filter((u) => u.id !== id); audit(db, "delete", "user", id);
      return done({ ok: true });
    }
  }

  throw new DemoError("Not found", 404);
}
