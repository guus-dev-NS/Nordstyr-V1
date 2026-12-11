// AI-agents (besluit Guus 11 dec 2026): benoemde AI-uitvoerders van taken, naast collega's. Een agent is alleen een naam
// om te tonen wie het werk doet; hij krijgt geen rechten en geen data. Lezen: iedereen in de tenant. Beheren: tenant.settings
// (database dwingt af; zonder recht 404).
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Identity } from "./auth.js";
import { withContext, type Tx } from "./db.js";

type Env = { Variables: { identity: Identity } };
export const agents = new Hono<Env>();
const run = <T>(c: Context<Env>, fn: (tx: Tx) => Promise<T>) =>
  withContext(c.get("identity").tenantId, c.get("identity").userId, fn);
const notFound = { error: "not_found" };
const uuid = z.uuid();
const Agent = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(1000).nullable().optional(),
  model: z.string().trim().max(100).nullable().optional(),
  status: z.enum(["active", "retired"]).optional(),
});
const cols = (tx: Tx) => tx`id, name, description, model, status, created_at`;
const canManage = (tx: Tx) => tx`select app.has_permission('tenant.settings') as ok`.then((r) => r[0].ok as boolean);
const json = async (c: Context<Env>) => { try { return await c.req.json(); } catch { return undefined; } };

agents.get("/", async (c) => c.json(await run(c, async (tx) => ({
  can_manage: await canManage(tx),
  agents: await tx`select ${cols(tx)} from app.agents order by status, name`,
}))));

agents.post("/", async (c) => {
  const b = Agent.safeParse(await json(c));
  if (!b.success) return c.json({ error: "invalid" }, 400);
  const d = b.data;
  const r = await run(c, async (tx) => {
    if (!(await canManage(tx))) return 404;
    if ((await tx`select 1 from app.agents where lower(name) = lower(${d.name})`).length) return 409;
    return (await tx`insert into app.agents (tenant_id, name, description, model, status)
      values (app.current_tenant(), ${d.name}, ${d.description ?? null}, ${d.model ?? null}, ${d.status ?? "active"})
      returning ${cols(tx)}`)[0];
  });
  if (r === 404) return c.json(notFound, 404);
  if (r === 409) return c.json({ error: "duplicate" }, 409);
  return c.json(r, 201);
});

agents.patch("/:id", async (c) => {
  const b = Agent.partial().safeParse(await json(c));
  if (!uuid.safeParse(c.req.param("id")).success || !b.success) return c.json({ error: "invalid" }, 400);
  const d = b.data;
  const has = (k: keyof typeof d) => k in d;
  const r = await run(c, async (tx) => {
    if (!(await canManage(tx))) return null;
    if (d.name && (await tx`select 1 from app.agents where lower(name) = lower(${d.name}) and id <> ${c.req.param("id")}`).length) return 409;
    return (await tx`update app.agents set
        name = coalesce(${d.name ?? null}, name),
        description = case when ${has("description")} then ${d.description ?? null} else description end,
        model = case when ${has("model")} then ${d.model ?? null} else model end,
        status = coalesce(${d.status ?? null}, status)
      where id = ${c.req.param("id")} returning ${cols(tx)}`)[0] ?? null;
  });
  if (r === 409) return c.json({ error: "duplicate" }, 409);
  return r ? c.json(r) : c.json(notFound, 404);
});

// Verwijderen maakt de uitvoerder op knopen leeg (FK set null); buiten dienst stellen houdt de historie zichtbaar.
agents.delete("/:id", async (c) => {
  if (!uuid.safeParse(c.req.param("id")).success) return c.json(notFound, 404);
  const r = await run(c, async (tx) => (await canManage(tx))
    ? tx`delete from app.agents where id = ${c.req.param("id")} returning id` : []);
  return r.length ? c.body(null, 204) : c.json(notFound, 404);
});
