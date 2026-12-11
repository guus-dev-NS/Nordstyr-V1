// AI-limieten: elke modelaanroep loopt via guardModel (reserveren, loggen, afronden); instellingen en platform-API.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, teardown, token } from "./fixture.js";
import { guardModel, QuotaError } from "../src/capture/guard.js";
import type { ExtractionModel } from "../src/capture/model.js";

const { app } = await import("../src/app.js");
const { platform } = await import("../src/platform.js");
const { sql } = await import("../src/db.js");

let ids: Record<string, string> = {};
const tk: Record<string, string> = {};
let calls = 0;
const fake = (fail = false): ExtractionModel => ({
  name: "Test m1", provider: "Test", modelId: "m1",
  extract: async () => { calls++; if (fail) throw new Error("kapot"); return { title: "t", purpose: "", steps: [], roles: [], exceptions: [], open_questions: [] }; },
  extractProcess: async () => { calls++; return {} as never; },
  analyze: async () => { calls++; return {}; },
});
const settings = (method: string, who: string, body?: unknown) => app.request("/v1/settings/ai-limits", {
  method, headers: { authorization: `Bearer ${tk[who]}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const platAdmin = randomUUID();

beforeAll(async () => {
  ids = await setup();
  for (const [who, u] of [["admin", ids.admin], ["reader", ids.reader], ["owner", ids.owner]] as const) tk[who] = await token({ tenant_id: ids.t, app_user_id: u });
  await sql`insert into app.platform_admins values (${platAdmin}, 'team@nordstyr.test')`;
});
afterAll(async () => { await sql`delete from app.platform_admins where auth_user_id = ${platAdmin}`; await teardown(ids); });

describe("guardModel", () => {
  it("logt elke aanroep, blokkeert vóór de aanroep bij het gebruikerslimiet en meldt het duidelijk", async () => {
    await sql`select app.platform_set_ai_limits(${ids.t}, 10, 2)`;
    const m = guardModel(fake(), { tenantId: ids.t, userId: ids.reader });
    await m.extract("tekst", "a.md");
    await expect(guardModel(fake(true), { tenantId: ids.t, userId: ids.reader }).extract("tekst", "a.md")).rejects.toThrow("kapot");
    calls = 0;
    const err = await m.extract("tekst", "a.md").catch((e) => e);
    expect(err).toBeInstanceOf(QuotaError);
    expect(err).toMatchObject({ reason: "user_limit", limit: 2, used: 2 });
    expect(err.message_nl).toContain("dagelijkse AI-limiet");
    expect(calls).toBe(0);   // model is niet aangeroepen
    const rows = await sql`select status, provider, model, route, chars_in from app.ai_runs where tenant_id = ${ids.t} order by id`;
    expect(rows.map((r) => r.status)).toEqual(["ok", "failed", "blocked"]);
    expect(rows[0]).toMatchObject({ provider: "Test", model: "m1", route: "import.page", chars_in: 5 });
  });
  it("tenantplafond geldt voor alle gebruikers samen", async () => {
    await sql`select app.platform_set_ai_limits(${ids.t}, 3, 20)`;
    await guardModel(fake(), { tenantId: ids.t, userId: ids.owner }).extract("x", "a.md");   // 3e telling (2 eerder)
    const err = await guardModel(fake(), { tenantId: ids.t, userId: ids.admin }).extract("x", "a.md").catch((e) => e);
    expect(err).toMatchObject({ reason: "tenant_limit", limit: 3 });
  });
});

describe("instellingen en platform", () => {
  it("beheerder ziet stand en zet limiet binnen het maximum; lezer niet", async () => {
    await sql`select app.platform_set_ai_limits(${ids.t}, 50, 20)`;
    expect(await (await settings("GET", "admin")).json()).toMatchObject({ tenant_limit: 50, user_limit: 20, user_limit_max: 20 });
    expect(await (await settings("PUT", "admin", { user_limit: 5 })).json()).toMatchObject({ user_limit: 5, user_limit_set: 5 });
    expect((await settings("PUT", "admin", { user_limit: 21 })).status).toBe(400);
    expect(await (await settings("PUT", "admin", { user_limit: null })).json()).toMatchObject({ user_limit: 20, user_limit_set: null });
    expect((await settings("GET", "reader")).status).toBe(404);
    expect((await settings("PUT", "reader", { user_limit: 1 })).status).toBe(404);
  });
  it("platform: overzicht en plafond per tenant; klanten komen er niet bij", async () => {
    const call = async (method: string, path: string, bearer: string, body?: unknown) => platform.request(path, { method,
      headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const team = await token({ sub: platAdmin, platform_admin: true });
    expect((await call("GET", "/platform/ai", tk.admin)).status).toBe(404);
    const ov = await (await call("GET", "/platform/ai", team)).json() as { tenant_id: string; used_today: number | string }[];
    expect(Number(ov.find((o) => o.tenant_id === ids.t)!.used_today)).toBe(3);
    expect((await call("PUT", `/platform/tenants/${ids.t}/ai-limits`, team, { daily_tenant: 100, daily_user_max: 10 })).status).toBe(200);
    expect(await (await settings("GET", "admin")).json()).toMatchObject({ tenant_limit: 100, user_limit_max: 10, user_limit: 10 });
    expect((await call("PUT", `/platform/tenants/${ids.t}/ai-limits`, team, { daily_tenant: -1, daily_user_max: 10 })).status).toBe(400);
  });
});

describe("rate limit op alle routes", () => {
  it("429 met Nederlandse melding en Retry-After boven het limiet; plafond alleen via platform", async () => {
    await sql`select app.platform_set_rate_limits(${ids.t}, 3, 1000)`;
    const get = () => app.request("/v1/me", { headers: { authorization: `Bearer ${tk.reader}` } });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await get()).status);
    expect(codes.filter((s) => s === 429).length).toBeGreaterThanOrEqual(2);
    const r = await get();
    expect(r.status).toBe(429);
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await r.json()).toMatchObject({ error: "rate_limited", scope: "user", limit: 3 });
    expect((await app.request("/v1/me", { headers: { authorization: `Bearer ${tk.owner}` } })).status).toBe(200);   // andere gebruiker
    const team = await token({ sub: platAdmin, platform_admin: true });
    const put = (b: unknown, bearer = team) => platform.request(`/platform/tenants/${ids.t}/rate-limits`, { method: "PUT",
      headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" }, body: JSON.stringify(b) });
    expect((await put({ per_user_min: 5, per_tenant_min: 10 }, tk.admin)).status).toBe(404);
    expect((await put({ per_user_min: 0, per_tenant_min: 10 })).status).toBe(400);
    expect((await put({ per_user_min: 180, per_tenant_min: 1200 })).status).toBe(200);
  });
});
