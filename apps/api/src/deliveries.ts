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

export async function logDelivery(tx: Tx, id: Identity, tool: string, query: string | null, items: Delivered[], channel: "mcp" | "api" = "mcp", withheld = 0) {
  await tx`insert into app.deliveries (tenant_id, user_id, channel, client_id, tool, query, items, withheld)
    values (${id.tenantId}, ${id.userId}, ${channel}, ${id.clientId ?? null}, ${tool}, ${query?.slice(0, 2000) ?? null},
            ${tx.json(items.slice(0, 200) as never)}, ${Math.min(withheld, 1000)})`;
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

// Overzicht (Deliver): aantallen per AI-toepassing, vragen zonder context en geleverde pagina's met een open voorstel.
// Alles via withContext, dus RLS bepaalt wat de lezer ziet (eigen leveringen, of de hele organisatie met audit.read).
// Geteld per toepassing, nooit per persoon. Geen opslag van cijfers.
export const overview = new Hono<Env>();
const DAYS = 7;

overview.get("/deliver", async (c) => {
  const { tenantId, userId } = c.get("identity");
  return c.json(await withContext(tenantId, userId, async (tx) => {
    const since = tx`now() - ${DAYS} * interval '1 day'`;
    const perClient = await tx`select coalesce(client_name, case when client_id is null then 'NordStyr-app' else 'Onbekende AI-toepassing' end) as client,
        count(*)::int as n from app.deliveries where at >= ${since} group by 1 order by n desc, 1`;
    const empty = await tx`select query, coalesce(client_name, case when client_id is null then 'NordStyr-app' else 'Onbekende AI-toepassing' end) as client,
        count(*)::int as n from app.deliveries
      where at >= ${since} and jsonb_array_length(items) = 0 and query is not null
      group by 1, 2 order by n desc, 1 limit 10`;
    const emptyTotal = await tx`select count(*)::int as n from app.deliveries where at >= ${since} and jsonb_array_length(items) = 0 and query is not null`;
    const tops = await tx`select i->>'id' as id, count(*)::int as n from app.deliveries d, jsonb_array_elements(d.items) i
      where d.at >= ${since} group by 1 order by n desc limit 5`;
    const hit = await tx`select i->>'id' as id, count(*)::int as n from app.deliveries d, jsonb_array_elements(d.items) i
      where d.at >= ${since} group by 1`;
    const gov = await governanceFor(tx), ref = await referenceFor(tx);
    const ids = [...new Set([...tops.map((r) => r.id as string), ...hit.map((r) => r.id as string)])];
    const titles = new Map([...((await gov?.titles(tx, ids)) ?? []), ...((await ref?.titles(tx, ids)) ?? [])]);
    const open = (await gov?.openProposals?.(tx, hit.map((r) => r.id as string))) ?? new Map();
    const touched = hit.filter((r) => open.has(r.id as string))
      .map((r) => ({ id: r.id as string, title: open.get(r.id as string)!.title, version: open.get(r.id as string)!.version, deliveries: r.n as number }))
      .sort((a, b) => b.deliveries - a.deliveries);
    const total = perClient.reduce((s, r) => s + (r.n as number), 0);
    const all = (await tx`select app.has_permission('audit.read') as ok`)[0].ok as boolean;
    return {
      days: DAYS, scope: all ? "organization" : "own", total, clients: perClient,
      no_context: { total: emptyTotal[0].n as number, items: empty },
      top_pages: tops.filter((r) => titles.has(r.id as string)).map((r) => ({ id: r.id as string, title: titles.get(r.id as string)!, deliveries: r.n as number })),
      open_proposals: touched,
    };
  }));
});

// Overzicht (Govern): wat wacht op eigenaren en hoe ver is de kennisbank klaar voor AI. Via withContext (RLS);
// per afdeling en pagina, nooit per persoon. Een kast die de lezer niet mag zien telt niet mee.
overview.get("/govern", async (c) => {
  const { tenantId, userId } = c.get("identity");
  return c.json(await withContext(tenantId, userId, async (tx) => {
    const gov = await governanceFor(tx);
    return (await gov?.overview?.(tx)) ?? { waiting: [], review_due: [], items: { label: "", total: 0, ready: 0 }, gaps: [], groups: [] };
  }));
});

// Startpagina: drie persoonlijke cijfers. Alleen eigen items (eigenaar) en eigen leveringen (RLS); geen organisatietotalen.
// `delivered` = leveringen van de afgelopen 7 dagen en de 7 dagen daarvoor (voor de trend).
overview.get("/me", async (c) => {
  const { tenantId, userId } = c.get("identity");
  return c.json(await withContext(tenantId, userId, async (tx) => {
    const gov = await governanceFor(tx);
    const waiting = (await gov?.overview?.(tx)) ?? { waiting: [], review_due: [] };
    const health = (await gov?.myHealth?.(tx)) ?? { total: 0, ok: 0, unwritten: 0, overdue: 0, gaps: [] };
    const [d] = await tx`select count(*) filter (where at >= now() - interval '7 days')::int as now,
        count(*) filter (where at < now() - interval '7 days' and at >= now() - interval '14 days')::int as before
      from app.deliveries where user_id = app.current_user_id()`;
    return {
      waiting: { proposals: waiting.waiting.length, reviews: waiting.review_due.length },
      health,
      delivered: { days: DAYS, now: d.now as number, before: d.before as number },
    };
  }));
});

// Overzicht (Capture): wat is er binnengekomen en waar is nog niets vastgelegd. Eigen bijdragen en wat de lezer mag zien (RLS).
overview.get("/capture", async (c) => {
  const { tenantId, userId } = c.get("identity");
  return c.json(await withContext(tenantId, userId, async (tx) => {
    const gov = await governanceFor(tx);
    return (await gov?.captureOverview?.(tx)) ?? { imported: 0, mine_waiting: [], stale_drafts: [], empty_total: 0, empty: [] };
  }));
});
