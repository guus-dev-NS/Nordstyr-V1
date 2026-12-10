// Platform-API: alleen team NordStyr (claim + app.platform_admins), klanten zien niets.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, teardown, token } from "./fixture.js";

const { platform } = await import("../src/platform.js");
const { sql } = await import("../src/db.js");

let ids: Record<string, string> = {};
const admin = randomUUID();
let created = "";
const call = async (method: string, path: string, bearer: string, body?: unknown) =>
  platform.request(path, { method, headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body) });

beforeAll(async () => {
  ids = await setup();
  await sql`insert into app.platform_admins values (${admin}, 'team@nordstyr.test')`;
});
afterAll(async () => {
  await sql`delete from app.platform_admins where auth_user_id = ${admin}`;
  await teardown(ids);
});

describe("Platform-API", () => {
  it("bestaat niet voor klanten, ook niet voor een tenantbeheerder of een vervalste claim", async () => {
    const tenantUser = await token({ sub: randomUUID(), tenant_id: ids.t, app_user_id: ids.reader });
    expect((await call("GET", "/platform/tenants", tenantUser)).status).toBe(404);
    const forged = await token({ sub: randomUUID(), platform_admin: true });   // claim zonder rij in platform_admins
    expect((await call("GET", "/platform/tenants", forged)).status).toBe(404);
  });

  it("maakt een tenant aan met IdP, schakelt modules en zet plan", async () => {
    const tk = await token({ sub: admin, platform_admin: true });
    const res = await call("POST", "/platform/tenants", tk,
      { name: "Platformtest", adminEmail: "admin@platform.test", idpType: "entra", idpRef: `tid-${randomUUID()}` });
    expect(res.status).toBe(201);
    created = (await res.json()).id;
    expect((await call("PUT", `/platform/tenants/${created}/modules/gov_library`, tk, { enabled: false })).status).toBe(200);
    expect((await call("PUT", `/platform/tenants/${created}/plan`, tk, { plan: "standard", limits: { max_users: 25 } })).status).toBe(200);
    const mods = await (await call("GET", "/platform/modules", tk)).json() as { code: string }[];
    expect(mods.map((m) => m.code)).toContain("gov_library");
    const ref = `tid-${randomUUID()}`;
    expect((await call("POST", `/platform/tenants/${created}/identity-providers`, tk, { kind: "entra", ref })).status).toBe(201);
    expect((await call("POST", `/platform/tenants/${created}/identity-providers`, tk, { kind: "entra", ref })).status).toBe(409);
    const list = await (await call("GET", "/platform/tenants", tk)).json();
    expect(list.find((t: { id: string }) => t.id === created)).toMatchObject({
      plan: "standard", limits: { max_users: 25 }, modules: ["connector_mcp", "ref_data", "src_link", "sso_entra"] });
  });

  it("weigert een onbekende module", async () => {
    const tk = await token({ sub: admin, platform_admin: true });
    expect((await call("PUT", `/platform/tenants/${created}/modules/bestaat_niet`, tk, { enabled: true })).status).toBe(400);
  });

  it("exporteert en wist pas na pauzeren met de juiste naam", async () => {
    const tk = await token({ sub: admin, platform_admin: true });
    const exp = await (await call("GET", `/platform/tenants/${created}/export`, tk)).json();
    expect(exp.tenant.name).toBe("Platformtest");
    expect(exp["app.users"]).toHaveLength(1);
    expect((await call("DELETE", `/platform/tenants/${created}`, tk, { confirmName: "Platformtest" })).status).toBe(400);
    expect((await call("PUT", `/platform/tenants/${created}/status`, tk, { status: "suspended" })).status).toBe(200);
    expect((await call("DELETE", `/platform/tenants/${created}`, tk, { confirmName: "Platformtest" })).status).toBe(200);
    const [{ n }] = await sql`select count(*)::int as n from app.tenants where id = ${created}`;
    expect(n).toBe(0);
  });
});
