// Platform > Demo: alleen team NordStyr, alleen demotenants; pakket laden in stappen, beginstand en wissen.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, teardown, token } from "./fixture.js";

const { platform } = await import("../src/platform.js");
const { sql } = await import("../src/db.js");
const { memoryStore, setFileStore } = await import("../src/capture/store.js");

let ids: Record<string, string> = {};
const admin = randomUUID();
let demo = "";
const store = memoryStore();
const call = async (method: string, path: string, bearer: string, body?: unknown) =>
  platform.request(path, { method, headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });

const pack = {
  pack: "apitest", version: 1, format: 1, seed: "x", company: { name: "[invullen]", fictional: true }, link_kinds: [], targets: {},
  org: { departments: [{ key: "svc", name: "Service" }],
    users: [{ key: "p.hoofd", name: "Merel Test", email: "merel@demo.invalid", department: "svc", role: "manager" }], agents: [] },
  library: { nodes: [
    { key: "afd.svc", parent: null, level: "afdeling", title: "Service", text: "Afdeling.", department: "svc" },
    { key: "svc.p", parent: "afd.svc", level: "proces", title: "Storing", text: "Storing.", department: "svc", owner: "p.hoofd", visibility: "tenant", published_at: "-10d" },
    { key: "svc.p.t1", parent: "svc.p", level: "taak", title: "Opnemen", text: "Opnemen.", department: "svc" },
  ] },
  flow: { branches: [], parallel: [], dependencies: [] },
  reference: { cabinets: [], items: [] }, links: [], activity: {}, demo_hooks: {},
};

beforeAll(async () => {
  ids = await setup();
  await sql`insert into app.platform_admins values (${admin}, 'team@nordstyr.test')`;
  setFileStore(store);
});
afterAll(async () => {
  setFileStore(undefined);
  if (demo) await sql.begin(async (tx) => {
    await tx`select set_config('app.purge_tenant', ${demo}, true)`;
    await tx`delete from app.tenants where id = ${demo}`;
  });
  await sql`delete from app.platform_admins where auth_user_id = ${admin}`;
  await teardown(ids);
});

describe("Platform-API demo", () => {
  it("bestaat niet voor klanten", async () => {
    const tenantUser = await token({ sub: randomUUID(), tenant_id: ids.t, app_user_id: ids.reader });
    expect((await call("GET", "/platform/demo", tenantUser)).status).toBe(404);
  });

  it("maakt een demotenant en laadt een pakket in stappen", async () => {
    const tk = await token({ sub: admin, platform_admin: true });
    const res = await call("POST", "/platform/demo", tk, { name: "Demo API", adminEmail: "beheer@demo.invalid" });
    expect(res.status).toBe(201);
    demo = (await res.json()).id;
    expect(await (await call("GET", `/platform/demo/${demo}`, tk)).json()).toEqual({ status: "empty" });

    expect((await call("PUT", `/platform/demo/${demo}/pack`, tk, "{niet json")).status).toBe(400);
    expect((await call("PUT", `/platform/demo/${demo}/pack`, tk, { ...pack, format: 2 })).status).toBe(400);
    const staged = await call("PUT", `/platform/demo/${demo}/pack`, tk, pack);
    expect(staged.status).toBe(200);
    expect(await staged.json()).toMatchObject({ status: "loading", phase: 1, pack: "apitest" });

    let s: { status: string } = { status: "loading" };
    for (let i = 0; i < 20 && s.status === "loading"; i++) {
      const r = await call("POST", `/platform/demo/${demo}/step`, tk, { rows: 2 });
      expect(r.status).toBe(200);
      s = await r.json();
    }
    expect(s).toMatchObject({ status: "ready" });
    const [{ n }] = await sql`select count(*)::int as n from gov_library.nodes where tenant_id = ${demo}`;
    expect(n).toBe(3);

    expect((await call("PUT", `/platform/demo/${demo}/pack`, tk, pack)).status).toBe(409);   // eerst beginstand
    const list = await (await call("GET", "/platform/demo", tk)).json() as { id: string; load_status: string }[];
    expect(list.find((t) => t.id === demo)).toMatchObject({ load_status: "ready" });
  });

  it("weigert een gewone tenant, ook met id", async () => {
    const tk = await token({ sub: admin, platform_admin: true });
    expect((await call("GET", `/platform/demo/${ids.t}`, tk)).status).toBe(404);
    expect((await call("PUT", `/platform/demo/${ids.t}/pack`, tk, pack)).status).toBe(404);
    expect((await call("POST", `/platform/demo/${ids.t}/step`, tk, {})).status).toBe(404);
    expect((await call("POST", `/platform/demo/${ids.t}/reset`, tk, { confirmName: "x" })).status).toBe(404);
  });

  it("beginstand laadt hetzelfde pakket opnieuw; wissen leegt ook de bestanden", async () => {
    const tk = await token({ sub: admin, platform_admin: true });
    await store.put(`${demo}/import/a.md`, new Uint8Array([1]), "text/markdown");
    await store.put(`${ids.t}/import/b.md`, new Uint8Array([1]), "text/markdown");
    expect((await call("POST", `/platform/demo/${demo}/restore`, tk, { confirmName: "Verkeerd" })).status).toBe(404);
    const r = await call("POST", `/platform/demo/${demo}/restore`, tk, { confirmName: "Demo API" });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ status: "loading", phase: 1 });

    const w = await call("POST", `/platform/demo/${demo}/reset`, tk, { confirmName: "Demo API" });
    expect(w.status).toBe(200);
    expect((await w.json()).files_deleted).toBe(0);   // al gewist bij beginstand
    expect(store.files.has(`${ids.t}/import/b.md`)).toBe(true);   // andere tenant blijft
    const [{ n }] = await sql`select count(*)::int as n from gov_library.nodes where tenant_id = ${demo}`;
    expect(n).toBe(0);
    const ev = await (await call("GET", "/platform/demo/events?limit=10", tk)).json() as { tenant_id: string; action: string }[];
    expect(ev.filter((e) => e.tenant_id === demo).map((e) => e.action)).toEqual(expect.arrayContaining(["create", "load", "reset"]));
  });
});
