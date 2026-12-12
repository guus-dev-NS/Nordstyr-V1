// Rollenbouwer-API voor tenantbeheerders: afdelingen, niveaus, rollen met rechten, toewijzingen en
// gebruikers. De database dwingt alles af (RLS + app.has_permission); deze laag valideert invoer.
// Zonder access.manage (of users.manage voor /users) bestaat /v1/admin niet: 404.
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Identity } from "./auth.js";
import { withContext, type Tx } from "./db.js";
import { governanceFor } from "./modules/registry.js";

type Env = { Variables: { identity: Identity } };
export const admin = new Hono<Env>();

const uuid = z.uuid();
const notFound = { error: "not_found" } as const;
const run = <T>(c: Context<Env>, fn: (tx: Tx) => Promise<T>) =>
  withContext(c.get("identity").tenantId, c.get("identity").userId, fn);
const body = async <S extends z.ZodType>(c: Context<Env>, schema: S) => schema.safeParse(await c.req.json().catch(() => null));
const idOk = (c: Context<Env>) => uuid.safeParse(c.req.param("id")).success;

// Toegang: access.manage voor alles behalve /users (users.manage).
admin.use("*", async (c, next) => {
  const code = c.req.path.startsWith("/v1/admin/users") && c.req.method !== "GET" ? "users.manage" : "access.manage";
  const [{ ok }] = await run(c, (tx) => tx`select app.has_permission(${code}) as ok`);
  if (!ok) return c.json(notFound, 404);
  await next();
});

// Rechtencatalogus: alleen rechten van de kern en van ingeschakelde modules.
admin.get("/permissions", async (c) => c.json(await run(c, (tx) => tx`
  select code, category, description from app.permissions
  where module_code is null or app.module_enabled(module_code) order by category, code`)));

// ---------------------------------------------------------------------------
// Afdelingen en niveaus
// ---------------------------------------------------------------------------
const Department = z.object({ name: z.string().trim().min(1).max(200), parent_id: uuid.nullable().optional() });
const Level = z.object({ name: z.string().trim().min(1).max(100), rank: z.int().min(1).max(50) });

admin.get("/departments", async (c) => c.json(await run(c, (tx) =>
  tx`select id, parent_id, name from app.departments order by name`)));
admin.post("/departments", async (c) => {
  const b = await body(c, Department);
  if (!b.success) return c.json({ error: "invalid" }, 400);
  const [row] = await run(c, (tx) => tx`insert into app.departments (tenant_id, parent_id, name)
    values (app.current_tenant(), ${b.data.parent_id ?? null}, ${b.data.name}) returning id, parent_id, name`);
  return c.json(row, 201);
});
admin.patch("/departments/:id", async (c) => {
  const b = await body(c, Department.partial());
  if (!idOk(c) || !b.success) return c.json({ error: "invalid" }, 400);
  const [row] = await run(c, (tx) => tx`update app.departments set
      name = coalesce(${b.data.name ?? null}, name),
      parent_id = case when ${b.data.parent_id !== undefined} then ${b.data.parent_id ?? null}::uuid else parent_id end
    where id = ${c.req.param("id")} returning id, parent_id, name`);
  return row ? c.json(row) : c.json(notFound, 404);
});
admin.delete("/departments/:id", async (c) => {
  if (!idOk(c)) return c.json(notFound, 404);
  const rows = await run(c, (tx) => tx`delete from app.departments where id = ${c.req.param("id")} returning id`);
  return rows.length ? c.body(null, 204) : c.json(notFound, 404);
});

admin.get("/levels", async (c) => c.json(await run(c, (tx) => tx`select id, name, rank from app.org_levels order by rank`)));
admin.post("/levels", async (c) => {
  const b = await body(c, Level);
  if (!b.success) return c.json({ error: "invalid" }, 400);
  const [row] = await run(c, (tx) => tx`insert into app.org_levels (tenant_id, name, rank)
    values (app.current_tenant(), ${b.data.name}, ${b.data.rank}) returning id, name, rank`);
  return c.json(row, 201);
});
admin.patch("/levels/:id", async (c) => {
  const b = await body(c, Level.partial());
  if (!idOk(c) || !b.success) return c.json({ error: "invalid" }, 400);
  const [row] = await run(c, (tx) => tx`update app.org_levels set name = coalesce(${b.data.name ?? null}, name),
    rank = coalesce(${b.data.rank ?? null}::int, rank) where id = ${c.req.param("id")} returning id, name, rank`);
  return row ? c.json(row) : c.json(notFound, 404);
});
admin.delete("/levels/:id", async (c) => {
  if (!idOk(c)) return c.json(notFound, 404);
  const rows = await run(c, (tx) => tx`delete from app.org_levels where id = ${c.req.param("id")} returning id`);
  return rows.length ? c.body(null, 204) : c.json(notFound, 404);
});

// ---------------------------------------------------------------------------
// Rollen met rechten (zelf te definiëren). Rechten vervangen als geheel: PUT .../permissions.
// ---------------------------------------------------------------------------
const Scope = z.enum(["own_department", "department_tree", "organization"]);
const Grants = z.array(z.object({ code: z.string().min(1), scope: Scope })).max(100);
const Role = z.object({ name: z.string().trim().min(1).max(100), description: z.string().max(500).nullable().optional(),
  permissions: Grants.optional() });

const roleList = (tx: Tx, id?: string) => tx`
  select r.id, r.name, r.description, r.is_system,
         coalesce(json_agg(json_build_object('code', rp.permission_code, 'scope', rp.scope) order by rp.permission_code)
                  filter (where rp.permission_code is not null), '[]') as permissions
  from app.roles r left join app.role_permissions rp on rp.role_id = r.id
  where ${id ?? null}::uuid is null or r.id = ${id ?? null}::uuid
  group by r.id order by r.is_system desc, r.name`;

async function setPermissions(tx: Tx, roleId: string, grants: z.infer<typeof Grants>) {
  await tx`delete from app.role_permissions where role_id = ${roleId}`;
  for (const g of grants) {
    await tx`insert into app.role_permissions (tenant_id, role_id, permission_code, scope)
      values (app.current_tenant(), ${roleId}, ${g.code}, ${g.scope})`;
  }
}

admin.get("/roles", async (c) => c.json(await run(c, (tx) => roleList(tx))));
admin.post("/roles", async (c) => {
  const b = await body(c, Role);
  if (!b.success) return c.json({ error: "invalid" }, 400);
  const role = await run(c, async (tx) => {
    const [{ id }] = await tx`insert into app.roles (tenant_id, name, description)
      values (app.current_tenant(), ${b.data.name}, ${b.data.description ?? null}) returning id`;
    await setPermissions(tx, id, b.data.permissions ?? []);
    return (await roleList(tx, id))[0];
  });
  return c.json(role, 201);
});
admin.patch("/roles/:id", async (c) => {
  const b = await body(c, Role.omit({ permissions: true }).partial());
  if (!idOk(c) || !b.success) return c.json({ error: "invalid" }, 400);
  const role = await run(c, async (tx) => {
    const rows = await tx`update app.roles set name = coalesce(${b.data.name ?? null}, name),
      description = case when ${b.data.description !== undefined} then ${b.data.description ?? null} else description end
      where id = ${c.req.param("id")} returning id`;
    return rows.length ? (await roleList(tx, c.req.param("id")))[0] : null;
  });
  return role ? c.json(role) : c.json(notFound, 404);
});
admin.put("/roles/:id/permissions", async (c) => {
  const b = await body(c, Grants);
  if (!idOk(c) || !b.success) return c.json({ error: "invalid" }, 400);
  const role = await run(c, async (tx) => {
    if (!(await roleList(tx, c.req.param("id"))).length) return null;
    await setPermissions(tx, c.req.param("id"), b.data);
    return (await roleList(tx, c.req.param("id")))[0];
  });
  return role ? c.json(role) : c.json(notFound, 404);
});
admin.delete("/roles/:id", async (c) => {
  if (!idOk(c)) return c.json(notFound, 404);
  const [r] = await run(c, (tx) => tx`select is_system from app.roles where id = ${c.req.param("id")}`);
  if (!r) return c.json(notFound, 404);
  if (r.is_system) return c.json({ error: "invalid", message: "startrol kan niet weg; pas hem aan" }, 400);
  await run(c, (tx) => tx`delete from app.roles where id = ${c.req.param("id")}`);
  return c.body(null, 204);
});

// ---------------------------------------------------------------------------
// Toewijzingen: gebruiker × rol × afdeling (null = organisatiebreed) × niveau
// ---------------------------------------------------------------------------
const Assignment = z.object({ user_id: uuid, role_id: uuid, department_id: uuid.nullable().optional(), org_level_id: uuid.nullable().optional() });

admin.get("/assignments", async (c) => {
  const user = c.req.query("user");
  if (user && !uuid.safeParse(user).success) return c.json([]);
  return c.json(await run(c, (tx) => tx`
    select ur.id, ur.user_id, u.email, ur.role_id, r.name as role, ur.department_id, d.name as department,
           ur.org_level_id, l.name as level
    from app.user_roles ur join app.users u on u.id = ur.user_id join app.roles r on r.id = ur.role_id
    left join app.departments d on d.id = ur.department_id left join app.org_levels l on l.id = ur.org_level_id
    where ${user ?? null}::uuid is null or ur.user_id = ${user ?? null}::uuid
    order by u.email, r.name`));
});
admin.post("/assignments", async (c) => {
  const b = await body(c, Assignment);
  if (!b.success) return c.json({ error: "invalid" }, 400);
  const [row] = await run(c, (tx) => tx`insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
    values (app.current_tenant(), ${b.data.user_id}, ${b.data.role_id}, ${b.data.department_id ?? null}, ${b.data.org_level_id ?? null})
    returning id`);
  return c.json(row, 201);
});
admin.delete("/assignments/:id", async (c) => {
  if (!idOk(c)) return c.json(notFound, 404);
  const rows = await run(c, (tx) => tx`delete from app.user_roles where id = ${c.req.param("id")} returning id`);
  return rows.length ? c.body(null, 204) : c.json(notFound, 404);
});

// ---------------------------------------------------------------------------
// Gebruikers (lezen: access.manage; status wijzigen: users.manage) en "wie ziet wat"
// ---------------------------------------------------------------------------
admin.get("/users", async (c) => c.json(await run(c, (tx) => tx`
  select id, email, display_name, status, idp_type, auth_user_id is not null as has_logged_in from app.users order by email`)));
// Gebruiker vooraf aanmaken op e-mail; koppelt bij de eerste login (app.resolve_login). Limiet: trigger user_limit.
admin.post("/users", async (c) => {
  const b = await body(c, z.object({ email: z.string().trim().toLowerCase().email().max(254), display_name: z.string().trim().max(200).optional() }));
  if (!b.success) return c.json({ error: "invalid", message: "ongeldig e-mailadres" }, 400);
  const row = await run(c, async (tx) => {
    const [dup] = await tx`select id from app.users where lower(email) = ${b.data.email}`;
    if (dup) return null;
    const [r] = await tx`insert into app.users (tenant_id, idp_type, email, display_name)
      values (app.current_tenant(), 'local', ${b.data.email}, ${b.data.display_name || null}) returning id, email, display_name, status`;
    return r;
  });
  return row ? c.json(row, 201) : c.json({ error: "exists", message: "dit e-mailadres bestaat al" }, 409);
});
admin.patch("/users/:id", async (c) => {
  const b = await body(c, z.object({ status: z.enum(["active", "deactivated"]) }));
  if (!idOk(c) || !b.success) return c.json({ error: "invalid" }, 400);
  if (c.req.param("id") === c.get("identity").userId) return c.json({ error: "invalid", message: "jezelf deactiveren kan niet" }, 400);
  const [row] = await run(c, (tx) => tx`update app.users set status = ${b.data.status} where id = ${c.req.param("id")} returning id, status`);
  return row ? c.json(row) : c.json(notFound, 404);
});
admin.get("/users/:id/access", async (c) => {
  if (!idOk(c)) return c.json(notFound, 404);
  const result = await run(c, async (tx) => {
    const [u] = await tx`select id, email from app.users where id = ${c.req.param("id")}`;
    if (!u) return null;
    const permissions = await tx`
      select distinct rp.permission_code as code, rp.scope, d.name as department, l.name as level
      from app.user_roles ur join app.role_permissions rp on rp.role_id = ur.role_id
      join app.permissions p on p.code = rp.permission_code
      left join app.departments d on d.id = ur.department_id left join app.org_levels l on l.id = ur.org_level_id
      where ur.user_id = ${u.id} and (p.module_code is null or app.module_enabled(p.module_code))
      order by 1, 3`;
    const gov = await governanceFor(tx);
    return { user: u, permissions, items: gov ? await gov.accessOf(tx, u.id as string) : [] };
  });
  return result ? c.json(result) : c.json(notFound, 404);
});
