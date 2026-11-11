// Static demo backend: used instead of the Express + MySQL API when VITE_STATIC=1 (Netlify build).
// Starts from /demo/seed.json and keeps every change in this browser's localStorage.
// Nothing is shared between visitors. Clear site data (or call resetDemo) to start over.

type Json = any;
const KEY = "lotselector-demo-v1";
const SESSION = "lotselector-demo-user";

let state: Json | null = null;
let loading: Promise<Json> | null = null;

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function load(): Promise<Json> {
  if (state) return state;
  loading ??= (async () => {
    try {
      const saved = localStorage.getItem(KEY);
      if (saved) return (state = JSON.parse(saved));
    } catch { /* ignore bad or blocked storage */ }
    const seed = await (await fetch("/demo/seed.json")).json();
    seed.audit = [];
    seed.next = { lot: 1000, block: 1000, project: 1000, model: 1000, inquiry: 1000, user: 1000, audit: 1 };
    return (state = seed);
  })();
  return loading;
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* quota: keep working in memory */ }
}

export function resetDemo() {
  try { localStorage.removeItem(KEY); localStorage.removeItem(SESSION); } catch { /* */ }
  state = null; loading = null;
}

const me = (): Json | null => { try { return JSON.parse(localStorage.getItem(SESSION) || "null"); } catch { return null; } };
const need = (admin = false) => {
  const u = me();
  if (!u) throw new HttpError(401, "Not signed in");
  if (admin && u.role !== "admin") throw new HttpError(403, "Admin only");
  return u;
};
const audit = (action: string, entity: string, entityId?: number | null, detail?: unknown) => {
  state!.audit.unshift({ id: state!.next.audit++, userEmail: me()?.email ?? "", action, entity, entityId: entityId ?? null, detail: detail ? JSON.stringify(detail) : null, createdAt: new Date().toISOString() });
  state!.audit.length = Math.min(state!.audit.length, 300);
};
const nid = (k: string) => state!.next[k]++;

const polygonOf = (b: Json) => {
  const p = b.polygon;
  if (!Array.isArray(p) || p.length < 3 || !p.every((q: any) => Array.isArray(q) && q.length === 2 && q.every((n: any) => Number.isFinite(Number(n))))) throw new HttpError(400, "polygon must be an array of at least 3 [x,z] points");
  return p.map((q: any) => [Number(q[0]), Number(q[1])]);
};
const lotFields = (b: Json) => ({
  blockId: Number(b.blockId), lotNumber: String(b.lotNumber ?? "").trim(), areaSqm: Number(b.areaSqm), price: Number(b.price),
  status: ["available", "reserved", "sold"].includes(b.status) ? b.status : "available",
  polygon: polygonOf(b), elevation: Number(b.elevation ?? 0), notes: b.notes ? String(b.notes) : null,
});
const setModels = (lot: Json, ids: unknown) => { if (Array.isArray(ids)) lot.modelIds = [...new Set(ids.map(Number))].filter(Number.isFinite); };

function inquiryRow(i: Json) {
  const lot = state!.lots.find((l: Json) => l.id === i.lotId);
  const block = lot && state!.blocks.find((b: Json) => b.id === lot.blockId);
  return { ...i, lot: { lotNumber: lot?.lotNumber ?? "?", status: lot?.status ?? "available", block: { name: block?.name ?? "?" } } };
}

function projectOut(p: Json) {
  const blocks = state!.blocks.filter((b: Json) => b.projectId === p.id).map((b: Json) => ({ ...b, lots: state!.lots.filter((l: Json) => l.blockId === b.id) }));
  return {
    ...p, blocks,
    roads: state!.roads.filter((r: Json) => r.projectId === p.id),
    amenities: state!.amenities.filter((a: Json) => a.projectId === p.id),
  };
}

async function readFile(f: File): Promise<string> {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(f); });
}
async function modelFields(fd: FormData, old?: Json) {
  const out: Json = {
    name: String(fd.get("name") ?? "").trim(), description: fd.get("description") ? String(fd.get("description")) : null,
    floorAreaSqm: Number(fd.get("floorAreaSqm")) || 0, bedrooms: Number(fd.get("bedrooms")) || 0, bathrooms: Number(fd.get("bathrooms")) || 0,
  };
  if (!out.name) throw new HttpError(400, "Name is required");
  const glb = fd.get("glb"), thumb = fd.get("thumbnail");
  if (glb instanceof File && glb.size) {
    if (glb.size > 4 * 1024 * 1024) throw new HttpError(400, "Demo mode keeps uploads in your browser, so .glb files are limited to 4 MB");
    out.glbUrl = await readFile(glb);
  } else out.glbUrl = old?.glbUrl ?? null;
  if (thumb instanceof File && thumb.size) out.thumbnailUrl = await readFile(thumb);
  else out.thumbnailUrl = old?.thumbnailUrl ?? null;
  return out;
}

export async function demoApi(path: string, method: string, body: Json, form: FormData | null): Promise<Json> {
  const S = await load();
  const url = new URL(path, "http://x");
  const p = url.pathname.replace(/^\/api/, "");
  const seg = p.split("/").filter(Boolean);
  const id = Number(seg[1]);

  // ---- auth
  if (p === "/auth/login" && method === "POST") {
    const u = S.users.find((x: Json) => x.email === String(body?.email) && x.password === String(body?.password ?? ""));
    if (!u) throw new HttpError(401, "Invalid email or password");
    const out = { id: u.id, email: u.email, role: u.role };
    localStorage.setItem(SESSION, JSON.stringify(out));
    return out;
  }
  if (p === "/auth/logout") { localStorage.removeItem(SESSION); return { ok: true }; }
  if (p === "/auth/me") return need();

  // ---- public reads
  if (p === "/projects" && method === "GET") return S.projects ?? [{ id: S.project.id, name: S.project.name }, ...(S.extraProjects ?? []).map((x: Json) => ({ id: x.id, name: x.name }))];
  if (seg[0] === "projects" && method === "GET") {
    const proj = allProjects().find((x: Json) => x.id === id);
    if (!proj) throw new HttpError(404, "Project not found");
    return projectOut(proj);
  }
  if (seg[0] === "house-models" && method === "GET") {
    if (!seg[1]) return S.models;
    const m = S.models.find((x: Json) => x.id === id);
    if (!m) throw new HttpError(404, "Model not found");
    return m;
  }
  if (seg[0] === "lots" && method === "GET") {
    const l = S.lots.find((x: Json) => x.id === id);
    if (!l) throw new HttpError(404, "Lot not found");
    const b = S.blocks.find((x: Json) => x.id === l.blockId);
    const { modelIds, ...rest } = l;
    return { ...rest, block: { id: b.id, name: b.name }, models: S.models.filter((m: Json) => (modelIds ?? []).includes(m.id)) };
  }

  // ---- inquiries
  if (p === "/inquiries" && method === "POST") {
    const name = String(body?.name ?? "").trim(), email = String(body?.email ?? "").trim();
    if (!name || !/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, "Name and a valid email are required");
    const lot = S.lots.find((l: Json) => l.id === Number(body.lotId));
    if (!lot) throw new HttpError(404, "Lot not found");
    const type = body.type === "reservation" ? "reservation" : "inquiry";
    if (type === "reservation" && lot.status !== "available") throw new HttpError(400, "This lot is not available to reserve");
    const row = { id: nid("inquiry"), lotId: lot.id, type, name: name.slice(0, 120), email: email.slice(0, 160), phone: body.phone ? String(body.phone).slice(0, 40) : null, message: body.message ? String(body.message).slice(0, 2000) : null, status: "new", createdAt: new Date().toISOString() };
    S.inquiries.push(row); save();
    return { id: row.id };
  }
  if (seg[0] === "inquiries") {
    need();
    if (method === "GET") {
      const st = url.searchParams.get("status");
      return S.inquiries.filter((i: Json) => !st || i.status === st).sort((a: Json, b: Json) => b.id - a.id).map(inquiryRow);
    }
    const inq = S.inquiries.find((i: Json) => i.id === id);
    if (!inq) throw new HttpError(404, "Inquiry not found");
    if (method === "PATCH") {
      const st = body?.status;
      if (!["new", "approved", "rejected", "handled"].includes(st)) throw new HttpError(400, "Invalid status");
      inq.status = st;
      if (st === "approved" && inq.type === "reservation") {
        const lot = S.lots.find((l: Json) => l.id === inq.lotId);
        if (lot?.status === "available") { lot.status = "reserved"; audit("status", "lot", lot.id, { from: "available", to: "reserved", via: `inquiry ${id}` }); }
      }
      audit("update", "inquiry", id, { status: st }); save();
      return inq;
    }
    if (method === "DELETE") { S.inquiries = S.inquiries.filter((i: Json) => i.id !== id); audit("delete", "inquiry", id); save(); return { ok: true }; }
  }

  // ---- lots (write)
  if (seg[0] === "lots") {
    need();
    if (method === "POST") {
      const lot = { id: nid("lot"), ...lotFields(body), modelIds: [] as number[] };
      setModels(lot, body.modelIds); S.lots.push(lot); audit("create", "lot", lot.id, { lotNumber: lot.lotNumber }); save();
      return lot;
    }
    const lot = S.lots.find((l: Json) => l.id === id);
    if (!lot) throw new HttpError(404, "Lot not found");
    if (method === "PUT") { Object.assign(lot, lotFields(body)); setModels(lot, body.modelIds); audit("update", "lot", id, { lotNumber: lot.lotNumber }); save(); return lot; }
    if (method === "PATCH" && seg[2] === "status") {
      if (!["available", "reserved", "sold"].includes(body?.status)) throw new HttpError(400, "Invalid status");
      lot.status = body.status; audit("status", "lot", id, { lotNumber: lot.lotNumber, to: body.status }); save(); return lot;
    }
    if (method === "DELETE") { need(true); S.lots = S.lots.filter((l: Json) => l.id !== id); S.inquiries = S.inquiries.filter((i: Json) => i.lotId !== id); audit("delete", "lot", id, { lotNumber: lot.lotNumber }); save(); return { ok: true }; }
  }

  // ---- house models (write)
  if (seg[0] === "house-models") {
    need();
    if (method === "POST") {
      const m = { id: nid("model"), ...(await modelFields(form ?? new FormData())) };
      S.models.push(m); audit("create", "house_model", m.id, { name: m.name }); save(); return m;
    }
    const old = S.models.find((m: Json) => m.id === id);
    if (!old) throw new HttpError(404, "Model not found");
    if (method === "PUT") { Object.assign(old, await modelFields(form ?? new FormData(), old)); audit("update", "house_model", id, { name: old.name }); save(); return old; }
    if (method === "DELETE") { need(true); S.models = S.models.filter((m: Json) => m.id !== id); S.lots.forEach((l: Json) => { l.modelIds = (l.modelIds ?? []).filter((x: number) => x !== id); }); audit("delete", "house_model", id, { name: old.name }); save(); return { ok: true }; }
  }

  // ---- admin
  if (seg[0] === "admin") {
    if (p === "/admin/stats") {
      need();
      const pid = Number(url.searchParams.get("projectId")) || undefined;
      const lots = S.lots.filter((l: Json) => !pid || S.blocks.find((b: Json) => b.id === l.blockId)?.projectId === pid);
      const by = (s: string) => lots.filter((l: Json) => l.status === s);
      const sum = (a: Json[]) => a.reduce((t, l) => t + l.price, 0);
      return { totalLots: lots.length, available: by("available").length, reserved: by("reserved").length, sold: by("sold").length, soldValue: sum(by("sold")), reservedValue: sum(by("reserved")), availableValue: sum(by("available")), totalArea: lots.reduce((t: number, l: Json) => t + l.areaSqm, 0), newInquiries: S.inquiries.filter((i: Json) => i.status === "new").length };
    }
    if (p === "/admin/audit") { need(true); return S.audit; }
    if (seg[1] === "projects") {
      need(true);
      if (method === "POST") {
        const name = String(body?.name ?? "").trim(); if (!name) throw new HttpError(400, "Name is required");
        const pr = { id: nid("project"), name, description: body.description || null, siteModelUrl: null, createdAt: new Date().toISOString() };
        (S.extraProjects ??= []).push(pr); audit("create", "project", pr.id, { name }); save(); return pr;
      }
      const pr = allProjects().find((x: Json) => x.id === Number(seg[2]));
      if (!pr) throw new HttpError(404, "Project not found");
      if (method === "PUT") {
        const name = String(body?.name ?? "").trim(); if (!name) throw new HttpError(400, "Name is required");
        pr.name = name; pr.description = body.description || null; audit("update", "project", pr.id, { name }); save(); return pr;
      }
      if (method === "DELETE") {
        const bids = S.blocks.filter((b: Json) => b.projectId === pr.id).map((b: Json) => b.id);
        S.lots = S.lots.filter((l: Json) => !bids.includes(l.blockId));
        S.blocks = S.blocks.filter((b: Json) => b.projectId !== pr.id);
        S.roads = S.roads.filter((x: Json) => x.projectId !== pr.id); S.amenities = S.amenities.filter((x: Json) => x.projectId !== pr.id);
        if (pr.id === S.project.id) S.project = null; else S.extraProjects = S.extraProjects.filter((x: Json) => x.id !== pr.id);
        audit("delete", "project", pr.id); save(); return { ok: true };
      }
    }
    if (seg[1] === "blocks") {
      need(true);
      if (method === "POST") {
        const name = String(body?.name ?? "").trim(); if (!name) throw new HttpError(400, "Name is required");
        const b = { id: nid("block"), projectId: Number(body.projectId), name }; S.blocks.push(b); audit("create", "block", b.id, { name }); save(); return b;
      }
      const b = S.blocks.find((x: Json) => x.id === Number(seg[2]));
      if (!b) throw new HttpError(404, "Block not found");
      if (method === "PUT") { b.name = String(body?.name ?? "").trim(); audit("update", "block", b.id, { name: b.name }); save(); return b; }
      if (method === "DELETE") { S.lots = S.lots.filter((l: Json) => l.blockId !== b.id); S.blocks = S.blocks.filter((x: Json) => x.id !== b.id); audit("delete", "block", b.id); save(); return { ok: true }; }
    }
    if (seg[1] === "users") {
      const cur = need(true);
      const safe = (u: Json) => ({ id: u.id, email: u.email, role: u.role });
      if (method === "GET") return S.users.map(safe);
      if (method === "POST") {
        const { email, password, role } = body ?? {};
        if (!/^\S+@\S+\.\S+$/.test(String(email))) throw new HttpError(400, "Valid email required");
        if (String(password ?? "").length < 8) throw new HttpError(400, "Password must be at least 8 characters");
        if (S.users.some((u: Json) => u.email === String(email))) throw new HttpError(409, "Email already exists");
        const u = { id: nid("user"), email: String(email), password: String(password), role: role === "staff" ? "staff" : "admin" };
        S.users.push(u); audit("create", "user", u.id, { email: u.email, role: u.role }); save(); return safe(u);
      }
      const uid = Number(seg[2]);
      const u = S.users.find((x: Json) => x.id === uid);
      if (!u) throw new HttpError(404, "User not found");
      if (method === "PUT") {
        if (body.password && String(body.password).length < 8) throw new HttpError(400, "Password must be at least 8 characters");
        if (uid === cur.id && body.role === "staff") throw new HttpError(400, "You cannot demote yourself");
        if (body.role) u.role = body.role === "staff" ? "staff" : "admin";
        if (body.password) u.password = String(body.password);
        audit("update", "user", uid, { role: body.role, passwordChanged: !!body.password }); save(); return safe(u);
      }
      if (method === "DELETE") {
        if (uid === cur.id) throw new HttpError(400, "You cannot delete yourself");
        S.users = S.users.filter((x: Json) => x.id !== uid); audit("delete", "user", uid); save(); return { ok: true };
      }
    }
  }
  throw new HttpError(404, `Demo API: no route for ${method} ${p}`);
}

function allProjects(): Json[] {
  return [...(state!.project ? [state!.project] : []), ...(state!.extraProjects ?? [])];
}
