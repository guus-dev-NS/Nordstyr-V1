// Integratietest tegen een database met alle migraties (scripts/db-test.sh draait die eerst).
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env.JWT_TEST_SECRET ??= "test-secret-only-for-local-tests";
const { app } = await import("../src/app.js");
const { sql } = await import("../src/db.js");

const secret = new TextEncoder().encode(process.env.JWT_TEST_SECRET);
const token = (claims: Record<string, unknown>) =>
  new SignJWT(claims).setProtectedHeader({ alg: "HS256" }).setAudience("authenticated").setExpirationTime("5m").sign(secret);
const get = async (path: string, bearer?: string) =>
  app.request(path, { headers: bearer ? { authorization: `Bearer ${bearer}` } : {} });

let ids: Record<string, string> = {};

beforeAll(async () => {
  // Opzet als platform (postgres, buiten RLS): tenant, lezer, eigenaar, twee boeken.
  const [{ t }] = await sql`select app.create_tenant('API-test', 'admin@api.test') as t`;
  const [{ t2 }] = await sql`select app.create_tenant('Ander', 'admin@ander.test') as t2`;
  const [{ root }] = await sql`select id as root from app.departments where tenant_id = ${t} and parent_id is null`;
  const lv = Object.fromEntries((await sql`select rank, id from app.org_levels where tenant_id = ${t}`).map((r) => [r.rank, r.id]));
  const rl = Object.fromEntries((await sql`select name, id from app.roles where tenant_id = ${t}`).map((r) => [r.name, r.id]));
  const [{ reader }] = await sql`insert into app.users (tenant_id, email) values (${t}, 'lezer@api.test') returning id as reader`;
  const [{ owner }] = await sql`insert into app.users (tenant_id, email) values (${t}, 'eigenaar@api.test') returning id as owner`;
  const [{ other }] = await sql`select id as other from app.users where tenant_id = ${t2}`;
  await sql`insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id) values
    (${t}, ${reader}, ${rl.Lezer}, ${root}, ${lv[4]}), (${t}, ${owner}, ${rl.Eigenaar}, ${root}, ${lv[1]})`;
  const [{ kast }] = await sql`insert into app.level_types (tenant_id, name, position) values (${t}, 'Kast', 1) returning id as kast`;
  const [{ open }] = await sql`insert into app.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
    values (${t}, ${kast}, 'Handboek', ${owner}, ${root}) returning id as open`;
  const [{ secret: geheim }] = await sql`insert into app.nodes (tenant_id, level_type_id, title, owner_user_id, department_id, org_level_id, visible_upward)
    values (${t}, ${kast}, 'Directie', ${owner}, ${root}, ${lv[1]}, false) returning id as secret`;
  await sql`insert into app.node_versions (tenant_id, node_id, version, status, content, created_by)
    values (${t}, ${open}, 1, 'published', ${sql.json({ stappen: ["Welkom"] })}, ${owner})`;
  ids = { t, t2, reader, other, open, geheim };
});

afterAll(async () => {
  await sql`delete from app.tenants where id in (${ids.t}, ${ids.t2})`.catch(() => {});
  await sql.end();
});

describe("API", () => {
  it("weigert zonder of met ongeldig token", async () => {
    expect((await get("/v1/me")).status).toBe(401);
    expect((await get("/v1/me", "rommel")).status).toBe(401);
    const noClaims = await token({ sub: "x" });
    expect((await get("/v1/me", noClaims)).status).toBe(401);
  });

  it("weigert gebruiker die niet bij de tenant uit het token hoort", async () => {
    const mixed = await token({ tenant_id: ids.t, app_user_id: ids.other });
    expect((await get("/v1/me", mixed)).status).toBe(401);
  });

  it("geeft profiel met rollen", async () => {
    const res = await get("/v1/me", await token({ tenant_id: ids.t, app_user_id: ids.reader }));
    expect(res.status).toBe(200);
    expect((await res.json()).roles[0]).toMatchObject({ role: "Lezer", level: "Werknemer" });
  });

  it("levert zichtbare pagina met gepubliceerde versie", async () => {
    const res = await get(`/v1/nodes/${ids.open}`, await token({ tenant_id: ids.t, app_user_id: ids.reader }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ title: "Handboek", version: 1, content: { stappen: ["Welkom"] } });
  });

  it("onzichtbaar en onbekend geven allebei 404", async () => {
    const tk = await token({ tenant_id: ids.t, app_user_id: ids.reader });
    expect((await get(`/v1/nodes/${ids.geheim}`, tk)).status).toBe(404);
    expect((await get(`/v1/nodes/00000000-0000-0000-0000-000000000000`, tk)).status).toBe(404);
    expect((await get(`/v1/nodes/geen-uuid`, tk)).status).toBe(404);
  });

  it("lijst toont alleen zichtbare kasten", async () => {
    const res = await get("/v1/nodes", await token({ tenant_id: ids.t, app_user_id: ids.reader }));
    expect((await res.json()).map((n: { title: string }) => n.title)).toEqual(["Handboek"]);
  });
});
