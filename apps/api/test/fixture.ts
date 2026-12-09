// Gedeelde testopzet: twee tenants, lezer (Werknemer), eigenaar (C-level), open en afgeschermde kast.
import { SignJWT } from "jose";
process.env.JWT_TEST_SECRET ??= "test-secret-only-for-local-tests";
const { sql } = await import("../src/db.js");

const secret = new TextEncoder().encode(process.env.JWT_TEST_SECRET);
export const token = (claims: Record<string, unknown>) =>
  new SignJWT(claims).setProtectedHeader({ alg: "HS256" }).setAudience("authenticated").setExpirationTime("5m").sign(secret);

export async function setup() {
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
  const [{ kast }] = await sql`insert into gov_library.level_types (tenant_id, name, position) values (${t}, 'Kast', 1) returning id as kast`;
  const [{ open }] = await sql`insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
    values (${t}, ${kast}, 'Handboek', ${owner}, ${root}) returning id as open`;
  const [{ secret: geheim }] = await sql`insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id, org_level_id, visible_upward)
    values (${t}, ${kast}, 'Directie', ${owner}, ${root}, ${lv[1]}, false) returning id as secret`;
  await sql`insert into gov_library.node_versions (tenant_id, node_id, version, status, content, created_by)
    values (${t}, ${open}, 1, 'published', ${sql.json({ stappen: ["Welkom"] })}, ${owner})`;
  const [{ admin }] = await sql`select id as admin from app.users where tenant_id = ${t} and email = 'admin@api.test'`;
  return { t, t2, reader, owner, admin, other, open, geheim } as Record<string, string>;
}

/** Zet een module aan of uit zoals team NordStyr dat doet. */
export const setModule = (tenant: string, code: string, on: boolean) =>
  sql`select app.platform_set_module(${tenant}, ${code}, ${on})`;

export async function teardown(ids: Record<string, string>) {
  for (const [id, name] of [[ids.t, "API-test"], [ids.t2, "Ander"]]) {
    await sql`select app.platform_set_status(${id}, 'suspended')`.catch(() => {});
    await sql`select app.platform_delete_tenant(${id}, ${name})`.catch(() => {});
  }
  await sql.end();
}

