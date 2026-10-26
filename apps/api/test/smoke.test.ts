// Smoke tests against a running API (npm run api) with seeded data: npm test -w apps/api
import { test } from "node:test";
import assert from "node:assert/strict";

const base = process.env.API_URL ?? "http://localhost:4000";
let cookie = "";

async function call(path: string, init: RequestInit & { json?: unknown; as?: string } = {}) {
  const headers: Record<string, string> = {};
  if (init.json !== undefined) headers["Content-Type"] = "application/json";
  if (init.as) headers.cookie = init.as;
  const res = await fetch(base + path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : undefined });
  const text = await res.text();
  return { res, body: text ? JSON.parse(text) : null };
}
async function login(email: string, password: string) {
  const { res } = await call("/api/auth/login", { method: "POST", json: { email, password } });
  return { status: res.status, cookie: (res.headers.get("set-cookie") ?? "").split(";")[0] };
}

test("public project loads with lots", async () => {
  const { body: list } = await call("/api/projects");
  const { body: project } = await call(`/api/projects/${list[0].id}`);
  assert.ok(project.blocks.length >= 1);
  assert.ok(Array.isArray(project.blocks[0].lots[0].polygon));
});

test("admin endpoints need login", async () => {
  assert.equal((await call("/api/admin/stats")).res.status, 401);
  assert.equal((await call("/api/lots/1", { method: "DELETE" })).res.status, 401);
});

test("bad login rejected, good login works", async () => {
  assert.equal((await login("admin@lots.local", "wrong")).status, 401);
  const ok = await login("admin@lots.local", "admin123");
  assert.equal(ok.status, 200);
  cookie = ok.cookie;
});

test("staff cannot use admin-only endpoints", async () => {
  const s = await login("staff@lots.local", "staff1234");
  assert.equal((await call("/api/admin/users", { as: s.cookie })).res.status, 403);
  assert.equal((await call("/api/lots/999999", { method: "DELETE", as: s.cookie })).res.status, 403);
});

test("inquiry validation and reserve-approve flow", async () => {
  const { body: list } = await call("/api/projects");
  const { body: project } = await call(`/api/projects/${list[0].id}`);
  const lot = project.blocks.flatMap((b: any) => b.lots).find((l: any) => l.status === "available");
  assert.equal((await call("/api/inquiries", { method: "POST", json: { lotId: lot.id, name: "", email: "bad" } })).res.status, 400);
  const created = await call("/api/inquiries", { method: "POST", json: { lotId: lot.id, type: "reservation", name: "Test", email: "t@example.com" } });
  assert.equal(created.res.status, 201);
  const ok = await call(`/api/inquiries/${created.body.id}`, { method: "PATCH", json: { status: "approved" }, as: cookie });
  assert.equal(ok.res.status, 200);
  assert.equal((await call(`/api/lots/${lot.id}`)).body.status, "reserved");
  await call(`/api/lots/${lot.id}/status`, { method: "PATCH", json: { status: "available" }, as: cookie });
  await call(`/api/inquiries/${created.body.id}`, { method: "DELETE", as: cookie });
});

test("polygon validation", async () => {
  const { res } = await call("/api/lots", { method: "POST", json: { blockId: 1, lotNumber: "X", areaSqm: 1, price: 1, polygon: [[0, 0]] }, as: cookie });
  assert.equal(res.status, 400);
});
