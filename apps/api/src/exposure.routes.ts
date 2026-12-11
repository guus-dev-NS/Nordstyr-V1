// Beheer van wat AI krijgt (Deliver): regels per item, koppeling en rol, en per koppeling open/allowlist.
// Alleen access.manage (database dwingt af; zonder recht 404). Titels via de modules: alleen als de beheerder het
// item zelf mag lezen (beheerder is niet automatisch lezer).
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Identity } from "./auth.js";
import { withContext, type Tx } from "./db.js";
import { governanceFor, referenceFor } from "./modules/registry.js";

type Env = { Variables: { identity: Identity } };
export const exposure = new Hono<Env>();
const run = <T>(c: Context<Env>, fn: (tx: Tx) => Promise<T>) =>
  withContext(c.get("identity").tenantId, c.get("identity").userId, fn);
const notFound = { error: "not_found" };
const canManage = (tx: Tx) => tx`select app.has_permission('access.manage') as ok`.then((r) => r[0].ok as boolean);
const json = async (c: Context<Env>) => { try { return await c.req.json(); } catch { return undefined; } };
const Rule = z.object({
  item_id: z.uuid(),
  client_id: z.uuid().nullable().optional(),
  role_id: z.uuid().nullable().optional(),
  effect: z.enum(["block", "allow"]),
  note: z.string().trim().max(500).nullable().optional(),
});

exposure.get("/", async (c) => {
  const r = await run(c, async (tx) => {
    if (!(await canManage(tx))) return null;
    // Koppelingen: die ooit iets kregen (leveringslog) plus die met een beleid.
    const clients = await tx`
      with seen as (select distinct on (client_id) client_id, client_name, at from app.deliveries
                    where client_id is not null order by client_id, at desc)
      select coalesce(s.client_id, p.client_id) as client_id, s.client_name as name, coalesce(p.mode, 'open') as mode, s.at as last_at
      from seen s full join app.ai_client_policies p on p.client_id = s.client_id
      order by s.at desc nulls last`;
    const rules = await tx`select r.id, r.item_id, r.client_id, r.role_id, ro.name as role, r.effect, r.note, r.created_at
      from app.ai_exposure_rules r left join app.roles ro on ro.id = r.role_id order by r.created_at`;
    const ids = rules.map((x) => x.item_id as string);
    const titles = new Map([...((await (await governanceFor(tx))?.titles(tx, ids)) ?? []),
      ...((await (await referenceFor(tx))?.titles(tx, ids)) ?? [])]);
    return { clients, rules: rules.map((x) => ({ ...x, title: titles.get(x.item_id as string) ?? null })) };
  });
  return r ? c.json(r) : c.json(notFound, 404);
});

exposure.post("/rules", async (c) => {
  const b = Rule.safeParse(await json(c));
  if (!b.success) return c.json({ error: "invalid" }, 400);
  const d = b.data;
  const r = await run(c, async (tx) => {
    if (!(await canManage(tx))) return 404;
    const dup = await tx`select 1 from app.ai_exposure_rules where item_id = ${d.item_id} and effect = ${d.effect}
      and client_id is not distinct from ${d.client_id ?? null}::uuid and role_id is not distinct from ${d.role_id ?? null}::uuid`;
    if (dup.length) return 409;
    if (d.role_id && !(await tx`select 1 from app.roles where id = ${d.role_id}`).length) return 400;
    return (await tx`insert into app.ai_exposure_rules (tenant_id, item_id, client_id, role_id, effect, note)
      values (app.current_tenant(), ${d.item_id}, ${d.client_id ?? null}, ${d.role_id ?? null}, ${d.effect}, ${d.note ?? null})
      returning id, item_id, client_id, role_id, effect, note, created_at`)[0];
  });
  if (r === 404) return c.json(notFound, 404);
  if (r === 409) return c.json({ error: "Deze regel bestaat al." }, 409);
  if (r === 400) return c.json({ error: "invalid" }, 400);
  return c.json(r, 201);
});

exposure.delete("/rules/:id", async (c) => {
  const id = z.uuid().safeParse(c.req.param("id"));
  if (!id.success) return c.json(notFound, 404);
  const n = await run(c, async (tx) => (await tx`delete from app.ai_exposure_rules where id = ${id.data} returning id`).length);
  return n ? c.body(null, 204) : c.json(notFound, 404);
});

exposure.put("/clients/:client", async (c) => {
  const id = z.uuid().safeParse(c.req.param("client"));
  const b = z.object({ mode: z.enum(["open", "allowlist"]) }).safeParse(await json(c));
  if (!id.success) return c.json(notFound, 404);
  if (!b.success) return c.json({ error: "invalid" }, 400);
  const r = await run(c, async (tx) => {
    if (!(await canManage(tx))) return null;
    return (await tx`insert into app.ai_client_policies (tenant_id, client_id, mode) values (app.current_tenant(), ${id.data}, ${b.data.mode})
      on conflict (tenant_id, client_id) do update set mode = excluded.mode, updated_at = now()
      returning client_id, mode`)[0];
  });
  return r ? c.json(r) : c.json(notFound, 404);
});
