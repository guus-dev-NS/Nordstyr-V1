// Leveringslog (Deliver): wat NordStyr aan welke AI-toepassing en gebruiker leverde. Elke MCP-tool die inhoud
// levert schrijft hier, in dezelfde transactie: geen levering zonder log. Opgeslagen zijn alleen ids + versie;
// titels komen bij het lezen via de governance-module, dus alleen voor wie de pagina zelf mag lezen.
// Iedereen ziet zijn eigen leveringen; met audit.read die van de hele organisatie.
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Identity } from "./auth.js";
import { withContext, type Tx } from "./db.js";
import { governanceFor, referenceFor } from "./modules/registry.js";

export type Delivered = { id: string; version: number | null };

export async function logDelivery(tx: Tx, id: Identity, tool: string, query: string | null, items: Delivered[], channel: "mcp" | "api" = "mcp") {
  await tx`insert into app.deliveries (tenant_id, user_id, channel, client_id, tool, query, items)
    values (${id.tenantId}, ${id.userId}, ${channel}, ${id.clientId ?? null}, ${tool}, ${query?.slice(0, 2000) ?? null},
            ${tx.json(items.slice(0, 200) as never)})`;
}

type Env = { Variables: { identity: Identity } };
export const deliveries = new Hono<Env>();

const Query = z.object({
  user: z.uuid().optional(),
  client: z.string().max(200).optional(),   // client_name, of 'app' voor leveringen zonder OAuth-client
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  before: z.coerce.number().int().positive().optional(),   // cursor: id van de laatste rij
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

type Row = { id: string; at: Date; user_id: string; user: string | null; client_id: string | null; client_name: string | null;
  tool: string; query: string | null; items: Delivered[] };

deliveries.get("/", async (c: Context<Env>) => {
  const q = Query.safeParse(c.req.query());
  if (!q.success) return c.json({ error: "invalid" }, 400);
  const f = q.data;
  const { tenantId, userId } = c.get("identity");
  const out = await withContext(tenantId, userId, async (tx) => {
    const rows = await tx<Row[]>`
      select d.id::text, d.at, d.user_id, coalesce(u.display_name, u.email) as user, d.client_id, d.client_name, d.tool, d.query, d.items
      from app.deliveries d left join app.users u on u.id = d.user_id
      where true
        ${f.user ? tx`and d.user_id = ${f.user}` : tx``}
        ${f.client === "app" ? tx`and d.client_id is null` : f.client ? tx`and d.client_name = ${f.client}` : tx``}
        ${f.from ? tx`and d.at >= ${f.from}::date` : tx``}
        ${f.to ? tx`and d.at < ${f.to}::date + 1` : tx``}
        ${f.before ? tx`and d.id < ${f.before}` : tx``}
      order by d.id desc
      limit ${f.limit}`;
    const ids = [...new Set(rows.flatMap((r) => r.items.map((i) => i.id)))];
    const titles = new Map([...((await (await governanceFor(tx))?.titles(tx, ids)) ?? []),
      ...((await (await referenceFor(tx))?.titles(tx, ids)) ?? [])]);
    const all = (await tx`select app.has_permission('audit.read') as ok`)[0].ok as boolean;
    return { rows, titles, all };
  });
  const items = out.rows.map((r) => ({
    id: r.id, at: r.at, user_id: r.user_id, user: r.user, client: r.client_name ?? (r.client_id ? "Onbekende AI-toepassing" : "NordStyr-app"),
    tool: r.tool, query: r.query,
    // Titel alleen als de lezer de pagina zelf mag zien; anders alleen dat er iets geleverd is.
    items: r.items.map((i) => ({ id: i.id, version: i.version, title: out.titles.get(i.id) ?? null })),
  }));
  return c.json({ items, scope: out.all ? "organization" : "own", next: out.rows.length === f.limit ? out.rows[out.rows.length - 1].id : null });
});

// Filterkeuzes: personen en AI-toepassingen die in het log voorkomen (binnen wat de lezer mag zien).
deliveries.get("/facets", async (c) => {
  const { tenantId, userId } = c.get("identity");
  return c.json(await withContext(tenantId, userId, async (tx) => ({
    users: await tx`select distinct u.id, coalesce(u.display_name, u.email) as name
      from app.deliveries d join app.users u on u.id = d.user_id order by 2`,
    clients: (await tx`select distinct coalesce(client_name, case when client_id is null then 'app' end) as c
      from app.deliveries where client_name is not null or client_id is null order by 1`).map((r) => r.c as string),
  })));
});
