import { Hono } from "hono";
import { verifyToken, type Identity } from "./auth.js";
import { withContext } from "./db.js";

type Env = { Variables: { identity: Identity } };
export const app = new Hono<Env>();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = { error: "not_found" };

app.get("/health", (c) => c.json({ ok: true }));

app.use("/v1/*", async (c, next) => {
  const token = c.req.header("authorization")?.replace(/^Bearer /i, "");
  const identity = token ? await verifyToken(token) : null;
  if (!identity) return c.json({ error: "unauthorized" }, 401);
  c.set("identity", identity);
  await next();
});

app.onError((e, c) => {
  // Ongeldige context (gebruiker niet (meer) actief in deze tenant) = niet ingelogd.
  if ((e as { code?: string }).code === "42501") return c.json({ error: "unauthorized" }, 401);
  console.error(e);
  return c.json({ error: "internal" }, 500);
});

const run = <T>(c: { get: (k: "identity") => Identity }, fn: Parameters<typeof withContext<T>>[2]) =>
  withContext(c.get("identity").tenantId, c.get("identity").userId, fn);

app.get("/v1/me", async (c) => {
  const me = await run(c, async (tx) => {
    const [user] = await tx`select id, email, display_name from app.users where id = app.current_user_id()`;
    const roles = await tx`
      select r.name as role, d.name as department, l.name as level
      from app.user_roles ur join app.roles r on r.id = ur.role_id
      left join app.departments d on d.id = ur.department_id
      left join app.org_levels l on l.id = ur.org_level_id
      where ur.user_id = app.current_user_id()`;
    return { ...user, roles };
  });
  return c.json(me);
});

// Eén knoop met de gepubliceerde versie. Geen recht of onbekend = 404 (bestaan lekt niet).
app.get("/v1/nodes/:id", async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json(notFound, 404);
  const node = await run(c, async (tx) => {
    const [n] = await tx`
      select n.id, n.title, n.parent_id, v.version, v.content
      from app.nodes n
      left join app.node_versions v on v.node_id = n.id and v.status = 'published'
      where n.id = ${id}`;
    return n;
  });
  return node ? c.json(node) : c.json(notFound, 404);
});

// Kinderen van een knoop (of de kasten als parent ontbreekt); alleen wat zichtbaar is.
app.get("/v1/nodes", async (c) => {
  const parent = c.req.query("parent");
  if (parent && !UUID.test(parent)) return c.json([]);
  const rows = await run(c, (tx) => parent
    ? tx`select id, title from app.nodes where parent_id = ${parent} order by title`
    : tx`select id, title from app.nodes n where parent_id is null
           or not exists (select 1 from app.nodes p where p.id = n.parent_id) order by title`);
  return c.json(rows);
});
