// Kennisverbanden (second brain): getypeerde verbanden tussen items uit elke module, en een neutraal graaf-endpoint.
// Module-agnostisch: welke module een id hoort weet de database (app.link_item_visible per actieve module).
// Rechten in de database: zien = beide punten zichtbaar (RLS), beslissen = eigenaar bron, bezwaar = eigenaar doel.
// Onzichtbaar = 404. Voorkant is vervangbaar: /v1/graph geeft alleen knopen, verbanden en tellingen, geen vorm.
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Identity } from "./auth.js";
import { withContext, type Tx } from "./db.js";
import { activeModules, governanceFor, referenceFor } from "./modules/registry.js";
import type { GraphNode } from "./modules/types.js";

type Env = { Variables: { identity: Identity } };
const run = <T>(c: Context<Env>, fn: (tx: Tx) => Promise<T>) =>
  withContext(c.get("identity").tenantId, c.get("identity").userId, fn);
const notFound = { error: "not_found" };
const json = async (c: Context<Env>) => { try { return await c.req.json(); } catch { return undefined; } };

/** Vaste soorten van NordStyr (besluit Guus 12 dec 2026; nieuwe soort = migratie + deze lijst). `part_of` = ladder,
 *  afgeleid, nooit opgeslagen. */
export const LINK_KINDS = ["depends_on", "feeds_into", "complies_with", "conflicts_with", "see_also",
  // Architectuurplaat: koppeling systeem-systeem, taak/proces gebruikt systeem, proces maakt/wijzigt dataobject.
  "exchanges_data_with", "uses_system", "maintains_data"] as const;
const LIVE = ["proposed", "active", "objected"];

const NewLink = z.object({
  from_id: z.uuid(), to_id: z.uuid(), kind: z.enum(LINK_KINDS),
  note: z.string().trim().max(1000).nullable().optional(),
  // Per soort gecontroleerd door de database (app.link_attributes_error); andere soorten: {}.
  attributes: z.record(z.string(), z.unknown()).optional(),
});
const Decide = z.object({
  status: z.enum(["active", "rejected", "objected", "retired"]),
  note: z.string().trim().max(1000).nullable().optional(),
});

/** Module van een zichtbaar item, of null (onbekend of onzichtbaar). */
async function moduleOf(tx: Tx, id: string): Promise<string | null> {
  for (const code of await activeModules(tx)) {
    const [{ ok }] = await tx`select app.link_item_visible(${code}, ${id}) as ok`;
    if (ok) return code;
  }
  return null;
}

async function titlesOf(tx: Tx, ids: string[]) {
  return new Map([...((await (await governanceFor(tx))?.titles(tx, ids)) ?? []),
    ...((await (await referenceFor(tx))?.titles(tx, ids)) ?? [])]);
}

const linkCols = (tx: Tx) => tx`id, from_module, from_id, to_module, to_id, kind, note, attributes, origin, status,
  proposed_by, proposed_at, decided_by, decided_at, review_note`;

export const links = new Hono<Env>();

// Verbanden van één item (beide richtingen), standaard alleen levend (voorstel, actief, bezwaar); ?all=1 = alles.
links.get("/", async (c) => {
  const item = z.uuid().safeParse(c.req.query("item"));
  if (!item.success) return c.json({ error: "invalid" }, 400);
  const all = c.req.query("all") === "1";
  const r = await run(c, async (tx) => {
    if (!(await moduleOf(tx, item.data))) return null;
    const rows = await tx`select ${linkCols(tx)} from app.links
      where (from_id = ${item.data} or to_id = ${item.data}) and (${all} or status = any(${LIVE}))
      order by proposed_at`;
    const titles = await titlesOf(tx, rows.flatMap((x) => [x.from_id, x.to_id]));
    return rows.map((x) => ({ ...x, from_title: titles.get(x.from_id) ?? null, to_title: titles.get(x.to_id) ?? null }));
  });
  return r ? c.json({ kinds: LINK_KINDS, links: r }) : c.json(notFound, 404);
});

// Voorstel: altijd status proposed (database dwingt af). Onzichtbaar of onbekend punt = 404, bestaat al = 409.
links.post("/", async (c) => {
  const b = NewLink.safeParse(await json(c));
  if (!b.success || b.data.from_id === b.data.to_id) return c.json({ error: "invalid" }, 400);
  const d = b.data;
  const r = await run(c, async (tx) => {
    const [fm, tm] = [await moduleOf(tx, d.from_id), await moduleOf(tx, d.to_id)];
    if (!fm || !tm) return 404;
    const dup = await tx`select 1 from app.links where from_id = ${d.from_id} and to_id = ${d.to_id}
      and kind = ${d.kind} and status = any(${LIVE})`;
    if (dup.length) return 409;
    return (await tx`insert into app.links (tenant_id, from_module, from_id, to_module, to_id, kind, note, attributes)
      values (app.current_tenant(), ${fm}, ${d.from_id}, ${tm}, ${d.to_id}, ${d.kind}, ${d.note ?? null},
              ${tx.json((d.attributes ?? {}) as never)})
      returning ${linkCols(tx)}`)[0];
  });
  if (r === 404) return c.json(notFound, 404);
  if (r === 409) return c.json({ error: "Dit verband bestaat al." }, 409);
  return c.json(r, 201);
});

// Beslissen: goedkeuren/afwijzen/intrekken (eigenaar bron) of bezwaar (eigenaar doel). Fout van de trigger = 400 met melding.
links.post("/:id/decide", async (c) => {
  const id = z.uuid().safeParse(c.req.param("id"));
  if (!id.success) return c.json(notFound, 404);
  const b = Decide.safeParse(await json(c));
  if (!b.success) return c.json({ error: "invalid" }, 400);
  const r = await run(c, async (tx) => (await tx`update app.links
    set status = ${b.data.status}, review_note = ${b.data.note ?? null} where id = ${id.data}
    returning ${linkCols(tx)}`)[0] ?? null);
  return r ? c.json(r) : c.json(notFound, 404);
});

// Eigen voorstel verwijderen (daarna kan alleen intrekken).
links.delete("/:id", async (c) => {
  const id = z.uuid().safeParse(c.req.param("id"));
  if (!id.success) return c.json(notFound, 404);
  const n = await run(c, async (tx) => (await tx`delete from app.links where id = ${id.data} returning id`).length);
  return n ? c.body(null, 204) : c.json(notFound, 404);
});

export type GraphEdge = { id: string; from: string; to: string; kind: string; status: string; origin: string; derived: boolean;
  attributes?: Record<string, unknown> };

/** Neutrale graaf voor elke voorkant: zichtbare knopen van alle actieve modules, verbanden (ladder als `part_of`,
 *  afgeleid) en per module alleen het aantal verborgen items (anonieme punten: geen id, titel of groep).
 *  ?status=active geeft alleen goedgekeurde verbanden; standaard alle levende. */
export const graph = new Hono<Env>();
graph.get("/", async (c) => {
  const onlyActive = c.req.query("status") === "active";
  const r = await run(c, async (tx) => {
    const sources: [string, GraphNode[]][] = [];
    const gov = await governanceFor(tx);
    if (gov?.graph) sources.push([gov.code, await gov.graph(tx)]);
    const ref = await referenceFor(tx);
    if (ref?.graph) sources.push([ref.code, await ref.graph(tx)]);

    const byId = new Map(sources.flatMap(([, ns]) => ns.map((n) => [n.id, n] as const)));
    const groupOf = (n: GraphNode) => {
      if (n.group !== undefined) return n.group;
      let top = n;
      for (let i = 0; i < 50 && top.parent_id && byId.has(top.parent_id); i++) top = byId.get(top.parent_id)!;
      return { id: top.id, name: top.title };
    };
    const nodes = sources.flatMap(([module, ns]) => ns.map((n) => ({
      id: n.id, module, type: n.type, title: n.title, parent_id: n.parent_id && byId.has(n.parent_id) ? n.parent_id : null,
      group: groupOf(n),
    })));
    const edges: GraphEdge[] = nodes.filter((n) => n.parent_id).map((n) => ({
      id: `part_of:${n.id}`, from: n.id, to: n.parent_id!, kind: "part_of", status: "active", origin: "ladder", derived: true,
    }));
    const statuses = onlyActive ? ["active"] : LIVE;
    for (const l of await tx`select id, from_id, to_id, kind, status, origin, attributes from app.links where status = any(${statuses})`) {
      if (byId.has(l.from_id) && byId.has(l.to_id))
        edges.push({ id: l.id, from: l.from_id, to: l.to_id, kind: l.kind, status: l.status, origin: l.origin, derived: false,
          attributes: l.attributes });
    }
    const hidden = (await tx`select module, hidden from app.link_hidden()`).map((h) => ({ module: h.module, count: Number(h.hidden) }));
    return { kinds: ["part_of", ...LINK_KINDS], nodes, edges, hidden };
  });
  return c.json(r);
});
