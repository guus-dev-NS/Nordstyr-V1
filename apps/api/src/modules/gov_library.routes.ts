// Beheer-API van governance-module 'gov_library' op /v1/library: indeling, knopen, versies met
// goedkeuren, toekenningen en reviewcyclus. Rechten dwingt de database af (RLS + gov_library.can);
// geen recht of onbekend = 404, zodat bestaan niet lekt. Module uit = de hele API bestaat niet.
import { Hono, type Context } from "hono";
import { z } from "zod";
import { govLibrary } from "./gov_library.js";
import { MAX_IMPORT_BYTES, toMarkdown } from "../capture/extract.js";
import { guardModel, QuotaError, quotaResponse } from "../capture/guard.js";
import { resolveModel, toMarkdownPage, type ModelConfig } from "../capture/model.js";
import { DrawSchema, drawnToTree, ImportTreeSchema, toImportTree, treeStats } from "../capture/tree.js";
import { fileStore, sha256Hex } from "../capture/store.js";
import type { Identity } from "../auth.js";
import { withContext, type Tx } from "../db.js";
import { SOURCE_ADAPTERS } from "../sources/registry.js";

type Env = { Variables: { identity: Identity } };
export const library = new Hono<Env>();

const uuid = z.uuid();
const notFound = { error: "not_found" } as const;
const body = async <S extends z.ZodType>(c: Context<Env>, s: S) => s.safeParse(await c.req.json().catch(() => null));
const ids = (c: Context<Env>, ...keys: string[]) => keys.every((k) => uuid.safeParse(c.req.param(k)).success);

/** Draait fn met RLS-context. Een RLS-weigering bij schrijven wordt null (= 404), niet 401. */
async function run<T>(c: Context<Env>, fn: (tx: Tx) => Promise<T>): Promise<T | null> {
  try {
    return await withContext(c.get("identity").tenantId, c.get("identity").userId, fn);
  } catch (e) {
    if ((e as { code?: string; message?: string }).code === "42501" && /row-level security/.test((e as Error).message)) return null;
    throw e;
  }
}
const reply = (c: Context<Env>, r: unknown, status: 200 | 201 = 200) =>
  r === null || r === undefined ? c.json(notFound, 404) : c.json(r, status);

library.use("*", async (c, next) => {
  const on = await run(c, async (tx) => (await tx`select app.module_enabled('gov_library') as on`)[0].on as boolean);
  if (!on) return c.json(notFound, 404);
  await next();
});

// ---------------------------------------------------------------------------
// Ladder (besluit 10 dec 2026): Bibliotheek > Kast > Proces > Taak > Stap. Vaste volgorde en diepte;
// iedereen leest, access.manage wijzigt alleen de namen. De database dwingt de ladder af.
// ---------------------------------------------------------------------------
const LevelName = z.object({ name: z.string().trim().min(1).max(100) });

library.get("/level-types", async (c) => reply(c, await run(c, (tx) =>
  tx`select id, name, position from gov_library.level_types order by position`)));
// Afdelingen waarin deze gebruiker een afdeling (bovenste laag) mag aanmaken: node.own in die afdeling.
library.get("/owned-departments", async (c) => reply(c, await run(c, (tx) =>
  tx`select id, name from app.departments where app.has_permission('node.own', id) order by name`)));
library.patch("/level-types/:id", async (c) => {
  const b = await body(c, LevelName);
  if (!ids(c, "id") || !b.success) return c.json({ error: "invalid" }, 400);
  return reply(c, await run(c, async (tx) => (await tx`update gov_library.level_types set name = ${b.data.name}
    where id = ${c.req.param("id")} returning id, name, position`)[0]));
});

// ---------------------------------------------------------------------------
// Knopen. Maker wordt eigenaar. Afdeling/niveau leeg = erft van boven.
// ---------------------------------------------------------------------------
const Node = z.object({
  parent_id: uuid.nullable().optional(),
  level_type_id: uuid.optional(),   // leeg = volgende laag onder parent_id, of Kast bovenaan
  title: z.string().trim().min(1).max(300),
  department_id: uuid.nullable().optional(),
  org_level_id: uuid.nullable().optional(),
  inherit: z.boolean().optional(),
  visible_upward: z.boolean().optional(),
  review_days: z.int().min(1).max(3650).nullable().optional(),
});
const nodeCols = (tx: Tx) => tx`id, parent_id, level_type_id, title, owner_user_id, department_id, org_level_id,
  inherit, visible_upward, extract(day from review_interval)::int as review_days, flow_kind, flow_lane, flow_parallel`;

library.post("/nodes", async (c) => {
  const b = await body(c, Node);
  if (!b.success) return c.json({ error: "invalid" }, 400);
  const d = b.data;
  return reply(c, await run(c, async (tx) => (await tx`
    insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id, department_id, org_level_id,
                                   inherit, visible_upward, review_interval)
    values (app.current_tenant(), ${d.parent_id ?? null},
            coalesce(${d.level_type_id ?? null}::uuid, (select id from gov_library.level_types where position = coalesce(
              (select l.position + 1 from gov_library.nodes n join gov_library.level_types l on l.id = n.level_type_id
                where n.id = ${d.parent_id ?? null}::uuid), 2))),
            ${d.title}, app.current_user_id(),
            ${d.department_id ?? null}, ${d.org_level_id ?? null}, ${d.inherit ?? true}, ${d.visible_upward ?? true},
            ${d.review_days ?? null}::int * interval '1 day')
    returning ${nodeCols(tx)}`)[0]), 201);
});

// Beheergegevens van één knoop (alleen voor de eigenaar).
library.get("/nodes/:id", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  return reply(c, await run(c, async (tx) => (await tx`select ${nodeCols(tx)} from gov_library.nodes
    where id = ${c.req.param("id")} and gov_library.can(id, 'own')`)[0]));
});

// Wijzigen en verplaatsen (parent_id). Eigenaar overdragen: owner_user_id.
library.patch("/nodes/:id", async (c) => {
  const b = await body(c, Node.partial().extend({ owner_user_id: uuid.optional() }));
  if (!ids(c, "id") || !b.success) return c.json({ error: "invalid" }, 400);
  const d = b.data;
  const has = (k: keyof typeof d) => k in d;
  return reply(c, await run(c, async (tx) => (await tx`update gov_library.nodes set
      title = coalesce(${d.title ?? null}, title),
      level_type_id = coalesce(${d.level_type_id ?? null}::uuid, level_type_id),
      owner_user_id = coalesce(${d.owner_user_id ?? null}::uuid, owner_user_id),
      parent_id = case when ${has("parent_id")} then ${d.parent_id ?? null}::uuid else parent_id end,
      department_id = case when ${has("department_id")} then ${d.department_id ?? null}::uuid else department_id end,
      org_level_id = case when ${has("org_level_id")} then ${d.org_level_id ?? null}::uuid else org_level_id end,
      inherit = coalesce(${d.inherit ?? null}::boolean, inherit),
      visible_upward = coalesce(${d.visible_upward ?? null}::boolean, visible_upward),
      review_interval = case when ${has("review_days")} then ${d.review_days ?? null}::int * interval '1 day' else review_interval end
    where id = ${c.req.param("id")} returning ${nodeCols(tx)}`)[0]));
});

library.delete("/nodes/:id", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  const r = await run(c, (tx) => tx`delete from gov_library.nodes where id = ${c.req.param("id")} returning id`);
  return r?.length ? c.body(null, 204) : c.json(notFound, 404);
});

// Knopen waarvan deze gebruiker eigenaar is (doelen bij verplaatsen; de interface bouwt het pad uit parent_id).
library.get("/owned-nodes", async (c) => reply(c, await run(c, (tx) =>
  tx`select n.id, n.title, n.parent_id, l.position from gov_library.nodes n join gov_library.level_types l on l.id = n.level_type_id
    where gov_library.can(n.id, 'own') order by n.title`)));

// Eigen recht op een knoop (voor de interface: welke knoppen tonen).
library.get("/nodes/:id/me", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  return reply(c, await run(c, async (tx) => {
    const [r] = await tx`select gov_library.can(${c.req.param("id")}, 'read') as read,
      gov_library.can(${c.req.param("id")}, 'contribute') as contribute, gov_library.can(${c.req.param("id")}, 'own') as own`;
    return r.read || r.contribute || r.own ? r : null;
  }));
});

// ---------------------------------------------------------------------------
// Procesvolgorde en beslispunten (besluiten Guus 10 dec 2026). Op een Proces (taken) en een Taak (stappen).
// Lezen: wie de knoop mag lezen; onzichtbare onderdelen vallen weg en een tak springt eroverheen.
// Wijzigen: 'own' op de ouder (het Proces voor taken), direct, zonder goedkeuring; audit via triggers.
// ---------------------------------------------------------------------------
const FlowKind = z.enum(["task", "decision"]);
const FlowLane = z.enum(["main", "side"]);
const BranchKind = z.enum(["next", "node", "end"]);
const Label = z.string().trim().min(1).max(100);

library.get("/nodes/:id/flow", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  const id = c.req.param("id");
  return reply(c, await run(c, async (tx) => {
    const [n] = await tx`select n.id, n.title, l.name as level, l.position, gov_library.can(n.id, 'own') as can_edit
      from gov_library.nodes n join gov_library.level_types l on l.id = n.level_type_id
      where n.id = ${id} and l.position in (3, 4)`;
    if (!n) return null;
    const items = await tx`select n.id, n.title, n.flow_kind, n.flow_lane, n.flow_parallel, n.flow_x as x, n.flow_y as y, gov_library.readiness(n.id) as readiness
      from gov_library.nodes n where n.parent_id = ${id} order by n.sort_key`;
    const deps = await tx`select d.id, d.node_id, d.after_id, a.title from gov_library.flow_dependencies d
      join gov_library.nodes a on a.id = d.after_id join gov_library.nodes w on w.id = d.node_id
      where w.parent_id = ${id} order by a.title, d.id`;
    const branches = await tx`select b.id, b.decision_id, b.label, b.kind, gov_library.visible_target(b.target_id) as target_id, b.end_label
      from gov_library.flow_branches b join gov_library.nodes d on d.id = b.decision_id
      where d.parent_id = ${id} order by b.sort_key`;
    return { ...n, items: items.map((i) => ({ ...i,
      depends_on: deps.filter((x) => x.node_id === i.id).map(({ id, after_id, title }) => ({ id, node_id: after_id, title })),
      branches: i.flow_kind !== "decision" ? [] : branches
      .filter((b) => b.decision_id === i.id)
      .map(({ decision_id: _, ...b }) => (b.kind === "node" && !b.target_id ? { ...b, kind: "end", end_label: null } : b)) })) };
  }));
});

// Volgorde (after: id van een broer/zus, null = vooraan), soort, baan en tegelijk (met de vorige) van één onderdeel.
library.patch("/nodes/:id/flow", async (c) => {
  const b = await body(c, z.object({ after: uuid.nullable().optional(), flow_kind: FlowKind.optional(), flow_lane: FlowLane.optional(),
    flow_parallel: z.boolean().optional(),
    x: z.number().finite().nullable().optional(), y: z.number().finite().nullable().optional() })
    .refine((v) => (v.x === undefined) === (v.y === undefined) && ((v.x ?? null) === null) === ((v.y ?? null) === null)));
  if (!ids(c, "id") || !b.success) return c.json({ error: "invalid" }, 400);
  const d = b.data;
  return reply(c, await run(c, async (tx) => {
    if ("x" in d && !(await tx`select gov_library.set_flow_pos(${c.req.param("id")}, ${d.x ?? null}::real, ${d.y ?? null}::real) as ok`)[0].ok) return null;
    const [{ ok }] = await tx`select gov_library.set_flow(${c.req.param("id")}, ${"after" in d}, ${d.after ?? null}::uuid,
      ${d.flow_kind ?? null}, ${d.flow_lane ?? null}, ${d.flow_parallel ?? null}::boolean) as ok`;
    if (!ok) return null;
    return (await tx`select n.id, n.flow_kind, n.flow_lane, n.flow_parallel, p.prev as after from gov_library.nodes n
      left join lateral (select s.id as prev from gov_library.nodes s where s.parent_id is not distinct from n.parent_id
        and s.sort_key < n.sort_key order by s.sort_key desc limit 1) p on true
      where n.id = ${c.req.param("id")}`)[0];
  }));
});

const Branch = z.object({ label: Label, kind: BranchKind.default("next"), target_id: uuid.nullable().optional(),
  end_label: Label.nullable().optional() });
const branchCols = (tx: Tx) => tx`id, label, kind, target_id, end_label`;

library.post("/nodes/:id/branches", async (c) => {
  const b = await body(c, Branch);
  if (!ids(c, "id") || !b.success) return c.json({ error: "invalid" }, 400);
  const d = b.data;
  return reply(c, await run(c, async (tx) => !(await tx`select gov_library.can_edit_flow(${c.req.param("id")}) as ok`)[0].ok ? null :
    (await tx`insert into gov_library.flow_branches (tenant_id, decision_id, label, kind, target_id, end_label)
    values (app.current_tenant(), ${c.req.param("id")}, ${d.label}, ${d.kind}, ${d.kind === "node" ? d.target_id ?? null : null},
      ${d.kind === "end" ? d.end_label ?? null : null})
    returning ${branchCols(tx)}`)[0]), 201);
});

// Wijzigen; after = andere tak van hetzelfde beslispunt (null = eerste) verplaatst de tak.
library.patch("/nodes/:id/branches/:bid", async (c) => {
  const b = await body(c, Branch.partial().extend({ after: uuid.nullable().optional() }));
  if (!ids(c, "id", "bid") || !b.success) return c.json({ error: "invalid" }, 400);
  const d = b.data;
  const [id, bid] = [c.req.param("id"), c.req.param("bid")];
  return reply(c, await run(c, async (tx) => {
    if (!(await tx`select gov_library.can_edit_flow(${id}) as ok`)[0].ok) return null;
    let key: string | null = null;
    if ("after" in d) {
      await tx`select pg_advisory_xact_lock(hashtext(${"branch:" + id}))`;
      const lo = d.after ? (await tx`select sort_key from gov_library.flow_branches where id = ${d.after} and decision_id = ${id} and id <> ${bid}`)[0]?.sort_key : null;
      if (d.after && !lo) return null;
      const [{ k }] = await tx`select gov_library.key_between(${lo ?? null}, (select min(sort_key) from gov_library.flow_branches
        where decision_id = ${id} and id <> ${bid} and (${lo ?? null}::text is null or sort_key > ${lo ?? null}::text collate "C"))) as k`;
      key = k;
    }
    const kind = d.kind ?? null;
    return (await tx`update gov_library.flow_branches set
        label = coalesce(${d.label ?? null}, label),
        kind = coalesce(${kind}, kind),
        target_id = case when coalesce(${kind}, kind) <> 'node' then null when ${"target_id" in d} then ${d.target_id ?? null}::uuid else target_id end,
        end_label = case when coalesce(${kind}, kind) <> 'end' then null when ${"end_label" in d} then ${d.end_label ?? null} else end_label end,
        sort_key = coalesce(${key}, sort_key)
      where id = ${bid} and decision_id = ${id} returning ${branchCols(tx)}`)[0];
  }));
});

library.delete("/nodes/:id/branches/:bid", async (c) => {
  if (!ids(c, "id", "bid")) return c.json(notFound, 404);
  const r = await run(c, (tx) => tx`delete from gov_library.flow_branches where id = ${c.req.param("bid")}
    and decision_id = ${c.req.param("id")} returning id`);
  return r?.length ? c.body(null, 204) : c.json(notFound, 404);
});

// "Pas na": node_id kan pas na after_id, over processen en afdelingen heen. Onzichtbare kant = weggelaten.
// Maken/verwijderen: recht op de volgorde van dit onderdeel (zoals takken); kring = 400 met melding.
const depCols = (tx: Tx, col: "after_id" | "node_id") => tx`d.id, x.id as node_id, x.title, l.name as level,
  gov_library.readiness(x.id) as readiness from gov_library.flow_dependencies d
  join gov_library.nodes x on x.id = d.${tx(col)} join gov_library.level_types l on l.id = x.level_type_id`;

library.get("/nodes/:id/dependencies", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  const id = c.req.param("id");
  return reply(c, await run(c, async (tx) => {
    if (!(await tx`select 1 from gov_library.nodes where id = ${id}`).length) return null;
    const [[{ can_edit }], depends_on, needed_by] = await Promise.all([
      tx`select gov_library.can_edit_flow(${id}) as can_edit`,
      tx`select ${depCols(tx, "after_id")} where d.node_id = ${id} order by x.title, d.id`,
      tx`select ${depCols(tx, "node_id")} where d.after_id = ${id} order by x.title, d.id`]);
    return { can_edit, depends_on, needed_by };
  }));
});

library.post("/nodes/:id/dependencies", async (c) => {
  const b = await body(c, z.object({ after_id: uuid }));
  if (!ids(c, "id") || !b.success) return c.json({ error: "invalid" }, 400);
  const id = c.req.param("id");
  return reply(c, await run(c, async (tx) => !(await tx`select gov_library.can_edit_flow(${id}) as ok`)[0].ok ? null :
    (await tx`insert into gov_library.flow_dependencies (tenant_id, node_id, after_id)
      values (app.current_tenant(), ${id}, ${b.data.after_id}) returning id, after_id as node_id`)[0]), 201);
});

library.delete("/nodes/:id/dependencies/:did", async (c) => {
  if (!ids(c, "id", "did")) return c.json(notFound, 404);
  const r = await run(c, (tx) => tx`delete from gov_library.flow_dependencies where id = ${c.req.param("did")}
    and node_id = ${c.req.param("id")} returning id`);
  return r?.length ? c.body(null, 204) : c.json(notFound, 404);
});

// ---------------------------------------------------------------------------
// Versies: bijdrager maakt concept/voorstel, eigenaar publiceert. Gepubliceerd = onveranderlijk.
// ---------------------------------------------------------------------------
const Content = z.record(z.string(), z.unknown());

library.get("/nodes/:id/versions", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  const rows = await run(c, (tx) => tx`select v.version, v.status, v.content, v.created_at, u.display_name as created_by,
      v.reviewed_at, v.note, v.review_note, s.file_name as source_name from gov_library.node_versions v
      left join app.users u on u.id = v.created_by
      left join gov_library.version_sources s on s.node_id = v.node_id and s.version = v.version
    where v.node_id = ${c.req.param("id")} order by v.version desc`);
  return rows?.length ? c.json(rows) : c.json(notFound, 404);
});

library.post("/nodes/:id/versions", async (c) => {
  const b = await body(c, z.object({ content: Content, status: z.enum(["draft", "proposed"]).default("draft"),
    note: z.string().trim().max(2000).optional() }));
  if (!ids(c, "id") || !b.success) return c.json({ error: "invalid" }, 400);
  return reply(c, await run(c, (tx) => govLibrary.addVersion(tx, c.req.param("id"), b.data.content, b.data.status, b.data.note)), 201);
});

library.patch("/nodes/:id/versions/:v", async (c) => {
  const b = await body(c, z.object({ content: Content.optional(), status: z.enum(["draft", "proposed"]).optional() }));
  const v = Number(c.req.param("v"));
  if (!ids(c, "id") || !Number.isInteger(v) || !b.success) return c.json({ error: "invalid" }, 400);
  return reply(c, await run(c, async (tx) => (await tx`update gov_library.node_versions set
      content = coalesce(${b.data.content ? tx.json(b.data.content as never) : null}::jsonb, content),
      status = coalesce(${b.data.status ?? null}, status)
    where node_id = ${c.req.param("id")} and version = ${v} and status in ('draft', 'proposed')
    returning version, status`)[0]));
});

// Documentimport (Capture): bestand wordt Markdown en een voorstel op deze pagina; de eigenaar beoordeelt.
// Met een taalmodel (tenantconfig of standaard, zie capture/model.ts) en structure != "0" wordt het een gestructureerde procespagina;
// mislukt dat, dan valt de import terug op de omgezette tekst. Het model draait buiten de transactie.
// Het originele bestand gaat naar de opslag (prefix per tenant) en wordt als bron aan de versie gekoppeld.
library.post("/nodes/:id/import", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  const id = c.req.param("id");
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return c.json({ error: "invalid" }, 400);
  if (file.size > MAX_IMPORT_BYTES) return c.json({ error: "too_large" }, 413);
  const ctx = await run(c, async (tx) => (await tx`select gov_library.can(${id}, 'contribute') as ok,
    (select l.position from gov_library.nodes n join gov_library.level_types l on l.id = n.level_type_id where n.id = ${id}) as pos,
    (select settings->'extraction' from app.tenants where id = app.current_tenant()) as cfg`)[0]);
  if (!ctx?.ok) return c.json(notFound, 404);
  const name = file.name.slice(0, 200);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const r = await toMarkdown(name, bytes);
  if (!r.ok) return c.json({ error: r.error }, r.error === "unsupported" ? 415 : 422);
  if (form?.get("mode") === "tree") return importTree(c, id, ctx.pos as number, ctx.cfg as ModelConfig, file, name, bytes, r.text);
  let text = r.text, note = `Geïmporteerd uit ${name}`;
  const raw = form?.get("structure") === "0" ? null : resolveModel(ctx.cfg as ModelConfig);
  const model = raw && guardModel(raw, c.get("identity"));
  if (model) {
    try {
      const page = toMarkdownPage(await model.extract(r.text, name));
      if (page) { text = page; note += `, gestructureerd met ${model.name}`; }
    } catch (e) {
      if (e instanceof QuotaError) return c.json(quotaResponse(e), 429);   // geen stille terugval: de gebruiker moet het weten
      console.error("extractie mislukt:", (e as Error).message);
      note += " (structureren mislukt, omgezet zonder taalmodel)";
    }
  }
  const store = fileStore();
  const path = store ? `${c.get("identity").tenantId}/${crypto.randomUUID()}` : null;
  const mime = (file.type || "application/octet-stream").slice(0, 200);
  if (store && path) await store.put(path, bytes, mime);
  try {
    const sha = await sha256Hex(bytes);
    return reply(c, await run(c, async (tx) => {
      const v = await govLibrary.addVersion(tx, id, { format: "markdown", text }, "proposed", note);
      if (v && path) await tx`insert into gov_library.version_sources (tenant_id, node_id, version, file_name, mime_type, size_bytes, sha256, storage_path, created_by)
        values (app.current_tenant(), ${id}, ${v.version}, ${name}, ${mime}, ${bytes.length}, ${sha}, ${path}, app.current_user_id())`;
      if (!v && store && path) await store.remove(path);
      return v;
    }), 201);
  } catch (e) {
    if (store && path) await store.remove(path);
    throw e;
  }
});

// Import als boom (mode=tree): het model splitst het document over Proces > Taak > Stap met volgorde en beslispunten.
// Resultaat = één importvoorstel; niets in de kennisbank tot de eigenaar het goedkeurt (gov_library.apply_import).
// Doelpagina: Kast (proces wordt aangemaakt) of Proces (taken komen eronder). Geen model of mislukt = foutmelding,
// geen stille terugval, zodat de gebruiker weet dat er niet gestructureerd is.
async function importTree(c: Context<Env>, id: string, pos: number, cfg: ModelConfig, file: File, name: string, bytes: Uint8Array, text: string) {
  if (pos !== 2 && pos !== 3) return c.json({ error: "level" }, 400);
  const raw = resolveModel(cfg);
  if (!raw) return c.json({ error: "no_model" }, 503);
  const model = guardModel(raw, c.get("identity"));
  let tree;
  try {
    tree = toImportTree(await model.extractProcess(text, name), pos);
  } catch (e) {
    if (e instanceof QuotaError) return c.json(quotaResponse(e), 429);
    console.error("procesextractie mislukt:", (e as Error).message);
    return c.json({ error: "model_failed" }, 502);
  }
  const stats = treeStats(tree);
  const store = fileStore();
  const path = store ? `${c.get("identity").tenantId}/${crypto.randomUUID()}` : null;
  const mime = (file.type || "application/octet-stream").slice(0, 200);
  if (store && path) await store.put(path, bytes, mime);
  try {
    const sha = await sha256Hex(bytes);
    return reply(c, await run(c, async (tx) => (await tx`insert into gov_library.import_proposals (tenant_id, parent_id, title, tree, note, model,
        file_name, mime_type, size_bytes, sha256, storage_path, created_by)
      values (app.current_tenant(), ${id}, ${tree.nodes[0].title}, ${tx.json(tree as never)},
        ${`Geïmporteerd uit ${name}, gestructureerd met ${model.name}`}, ${model.name},
        ${name}, ${mime}, ${bytes.length}, ${sha}, ${path}, app.current_user_id())
      returning id, title, status`)[0]).then((p) => (p ? { ...p, ...stats } : p)) ?? null, 201);
  } catch (e) {
    if (store && path) await store.remove(path);
    throw e;
  }
}

// Getekend proces (Capture > Teken een proces): zelfde importvoorstel als document-import, zonder bestand en model.
// Doelpagina = Kast; niets in de kennisbank tot de eigenaar het voorstel goedkeurt.
library.post("/nodes/:id/draw-proposal", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  const id = c.req.param("id");
  const b = await body(c, DrawSchema);
  if (!b.success) return c.json({ error: "invalid" }, 400);
  const tree = drawnToTree(b.data);
  const stats = treeStats(tree);
  const ctx = await run(c, async (tx) => (await tx`select gov_library.can(${id}, 'contribute') as ok,
    (select l.position from gov_library.nodes n join gov_library.level_types l on l.id = n.level_type_id where n.id = ${id}) as pos`)[0]);
  if (!ctx?.ok) return c.json(notFound, 404);
  if (ctx.pos !== 2) return c.json({ error: "level" }, 400);
  return reply(c, await run(c, async (tx) => (await tx`insert into gov_library.import_proposals (tenant_id, parent_id, title, tree, note, created_by)
    values (app.current_tenant(), ${id}, ${b.data.title}, ${tx.json(tree as never)}, 'Getekend in de schema-editor', app.current_user_id())
    returning id, title, status`)[0]).then((p) => (p ? { ...p, ...stats } : p)) ?? null, 201);
});

const proposalCols = (tx: Tx) => tx`p.id, p.parent_id, n.title as parent_title, p.title, p.status, p.note, p.review_note, p.model,
  p.file_name, p.root_ids, p.created_at, p.decided_at, u.email as created_by_email, gov_library.can(p.parent_id, 'own') as can_decide`;

// Importvoorstellen: indiener ziet de eigen, eigenaar die op zijn pagina's (RLS). Standaard alleen open voorstellen.
library.get("/import-proposals", async (c) => {
  const status = c.req.query("status") ?? "proposed";
  return reply(c, await run(c, (tx) => tx`select ${proposalCols(tx)} from gov_library.import_proposals p
    join gov_library.nodes n on n.id = p.parent_id left join app.users u on u.id = p.created_by
    where ${status === "all"} or p.status = ${status} order by p.created_at desc limit 100`));
});
library.get("/import-proposals/:id", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  return reply(c, await run(c, async (tx) => {
    const [p] = await tx`select ${proposalCols(tx)}, p.tree, p.applied_tree from gov_library.import_proposals p
      join gov_library.nodes n on n.id = p.parent_id left join app.users u on u.id = p.created_by where p.id = ${c.req.param("id")}`;
    return p ? { ...p, ...treeStats(p.tree as never) } : null;
  }));
});
// Goedkeuren (eigenaar doelpagina), eventueel met aangepaste boom: alles in één transactie.
library.post("/import-proposals/:id/apply", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  const raw = await c.req.json().catch(() => ({})) as { tree?: unknown };
  const t = raw?.tree === undefined ? null : ImportTreeSchema.safeParse(raw.tree);
  if (t && !t.success) return c.json({ error: "invalid" }, 400);
  return reply(c, await run(c, async (tx) => {
    const [{ roots }] = await tx`select gov_library.apply_import(${c.req.param("id")}, ${t ? tx.json(t.data as never) : null}::jsonb) as roots`;
    return roots ? { root_ids: roots } : null;
  }));
});
library.post("/import-proposals/:id/reject", async (c) => {
  const b = await body(c, z.object({ reason: z.string().trim().min(1).max(2000) }));
  if (!ids(c, "id")) return c.json(notFound, 404);
  if (!b.success) return c.json({ error: "invalid" }, 400);
  return reply(c, await run(c, async (tx) => (await tx`update gov_library.import_proposals set status = 'rejected', review_note = ${b.data.reason}
    where id = ${c.req.param("id")} and status = 'proposed' returning id, status`)[0]));
});

// Origineel bestand van een geïmporteerde versie: eigenaar of uploader (RLS op version_sources), anders 404.
library.get("/nodes/:id/versions/:v/source", async (c) => {
  const v = Number(c.req.param("v"));
  if (!ids(c, "id") || !Number.isInteger(v)) return c.json(notFound, 404);
  const src = await run(c, async (tx) => (await tx`select file_name, mime_type, storage_path from gov_library.version_sources
    where node_id = ${c.req.param("id")} and version = ${v}`)[0]);
  const file = src ? await fileStore()?.get(src.storage_path) : null;
  if (!src || !file) return c.json(notFound, 404);
  return new Response(file.bytes as BodyInit, { headers: { "content-type": src.mime_type,
    "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(src.file_name)}`, "cache-control": "private, no-store" } });
});

// Importopties voor de webapp: welk taalmodel structureert (null = alleen omzetten).
library.get("/import-options", async (c) => {
  const cfg = await run(c, async (tx) => (await tx`select settings->'extraction' as cfg from app.tenants where id = app.current_tenant()`)[0]?.cfg);
  return c.json({ model: resolveModel(cfg as ModelConfig)?.name ?? null, max_bytes: MAX_IMPORT_BYTES });
});

// Pagina's waarop deze gebruiker mag bijdragen (doel voor import), alfabetisch.
library.get("/contributable-nodes", async (c) => reply(c, await run(c, (tx) =>
  tx`with recursive up as (
      select n.id as start, n.parent_id, array[]::text[] as path from gov_library.nodes n where gov_library.can(n.id, 'contribute')
      union all
      select up.start, p.parent_id, p.title || up.path from up join gov_library.nodes p on p.id = up.parent_id)
    -- pad tot zover zichtbaar (RLS); bovenaan eerst
    select n.id, n.title, l.position, (select path from up where up.start = n.id order by cardinality(path) desc limit 1) as path
    from gov_library.nodes n join gov_library.level_types l on l.id = n.level_type_id
    where gov_library.can(n.id, 'contribute') order by n.title`)));

// Publiceren: alleen eigenaar. Vorige gepubliceerde versie wordt superseded.
library.post("/nodes/:id/versions/:v/publish", async (c) => {
  const v = Number(c.req.param("v"));
  if (!ids(c, "id") || !Number.isInteger(v)) return c.json(notFound, 404);
  return reply(c, await run(c, async (tx) => {
    if (!(await tx`select gov_library.can(${c.req.param("id")}, 'own') as ok`)[0].ok) return null;
    const [target] = await tx`select status from gov_library.node_versions where node_id = ${c.req.param("id")} and version = ${v}`;
    if (!target || !["draft", "proposed"].includes(target.status)) return null;
    await tx`update gov_library.node_versions set status = 'superseded' where node_id = ${c.req.param("id")} and status = 'published'`;
    return (await tx`update gov_library.node_versions set status = 'published', reviewed_at = now(), reviewed_by = app.current_user_id()
      where node_id = ${c.req.param("id")} and version = ${v} returning version, status, reviewed_at`)[0];
  }));
});

// Afwijzen: alleen eigenaar, alleen een voorstel, met reden. Afgewezen is definitief (trigger).
library.post("/nodes/:id/versions/:v/reject", async (c) => {
  const b = await body(c, z.object({ reason: z.string().trim().min(1).max(2000) }));
  const v = Number(c.req.param("v"));
  if (!ids(c, "id") || !Number.isInteger(v)) return c.json(notFound, 404);
  if (!b.success) return c.json({ error: "invalid" }, 400);
  return reply(c, await run(c, async (tx) => {
    if (!(await tx`select gov_library.can(${c.req.param("id")}, 'own') as ok`)[0].ok) return null;
    return (await tx`update gov_library.node_versions set status = 'rejected', review_note = ${b.data.reason},
        reviewed_at = now(), reviewed_by = app.current_user_id()
      where node_id = ${c.req.param("id")} and version = ${v} and status = 'proposed'
      returning version, status, review_note`)[0];
  }));
});

// Inbox: openstaande voorstellen op knopen waarvan deze gebruiker eigenaar is, oudste eerst.
library.get("/proposals", async (c) => reply(c, await run(c, (tx) => tx`
  select n.id as node_id, n.title, v.version, v.note, v.created_at, u.display_name as created_by,
         (select p.version from gov_library.node_versions p where p.node_id = n.id and p.status = 'published') as published_version
  from gov_library.node_versions v
  join gov_library.nodes n on n.id = v.node_id
  left join app.users u on u.id = v.created_by
  where v.status = 'proposed' and gov_library.can(n.id, 'own')
  order by v.created_at`)));

// Reviewcyclus: eigenaar bevestigt dat de gepubliceerde versie nog klopt.
library.post("/nodes/:id/review", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  return reply(c, await run(c, async (tx) => {
    if (!(await tx`select gov_library.can(${c.req.param("id")}, 'own') as ok`)[0].ok) return null;
    return (await tx`update gov_library.node_versions set reviewed_at = now(), reviewed_by = app.current_user_id()
      where node_id = ${c.req.param("id")} and status = 'published' returning version, reviewed_at`)[0];
  }));
});

// Pagina's waarvan de review verlopen is, voor wie eigenaar is.
library.get("/review-due", async (c) => reply(c, await run(c, (tx) => tx`
  select n.id, n.title, v.version, v.reviewed_at, v.reviewed_at + n.review_interval as due_at
  from gov_library.nodes n join gov_library.node_versions v on v.node_id = n.id and v.status = 'published'
  where n.review_interval is not null and v.reviewed_at + n.review_interval < now() and gov_library.can(n.id, 'own')
  order by due_at`)));

// ---------------------------------------------------------------------------
// Toekenningen op een knoop: eigenaar of access.manage
// ---------------------------------------------------------------------------
const Grant = z.object({
  subject_type: z.enum(["user", "group", "role", "department"]),
  subject_id: uuid,
  permission: z.enum(["read", "contribute", "own"]),
  min_level_rank: z.int().min(1).max(50).nullable().optional(),
});

library.get("/nodes/:id/grants", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  const rows = await run(c, async (tx) => {
    if (!(await tx`select gov_library.can(${c.req.param("id")}, 'own') or app.has_permission('access.manage') as ok`)[0].ok) return null;
    return tx`select id, subject_type, subject_id, permission, min_level_rank from gov_library.grants
      where node_id = ${c.req.param("id")} order by subject_type, permission`;
  });
  return reply(c, rows);
});
library.post("/nodes/:id/grants", async (c) => {
  const b = await body(c, Grant);
  if (!ids(c, "id") || !b.success) return c.json({ error: "invalid" }, 400);
  const d = b.data;
  return reply(c, await run(c, async (tx) => (await tx`insert into gov_library.grants
      (tenant_id, node_id, subject_type, subject_id, permission, min_level_rank)
    values (app.current_tenant(), ${c.req.param("id")}, ${d.subject_type}, ${d.subject_id}, ${d.permission}, ${d.min_level_rank ?? null})
    returning id, subject_type, subject_id, permission, min_level_rank`)[0]), 201);
});
// ---------------------------------------------------------------------------
// Externe bronnen: verwijzing naar PIM, DAM, brandbank, HR- of legal-systeem, zonder inhoud op te slaan.
// Lezen met leesrecht op de knoop, vastleggen alleen door de eigenaar. Adapter = connectormodule.
// ---------------------------------------------------------------------------
const NewSource = z.object({ adapter: z.string().default("link"), system: z.string().trim().min(1).max(100),
  label: z.string().trim().min(1).max(200), ref: z.string().trim().min(1).max(2000) });

library.get("/source-adapters", async (c) => reply(c, await run(c, async (tx) => {
  const out = [];
  for (const a of Object.values(SOURCE_ADAPTERS))
    if ((await tx`select app.module_enabled(${a.module}) as on`)[0].on) out.push({ code: a.code });
  return out;
})));
library.get("/nodes/:id/sources", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  return reply(c, await run(c, async (tx) => {
    if (!(await tx`select gov_library.can(${c.req.param("id")}, 'read') as ok`)[0].ok) return null;
    return tx`select id, adapter, system, label, ref, created_at from gov_library.node_sources
      where node_id = ${c.req.param("id")} order by created_at`;
  }));
});
library.post("/nodes/:id/sources", async (c) => {
  const b = await body(c, NewSource);
  if (!ids(c, "id") || !b.success) return c.json({ error: "invalid" }, 400);
  const adapter = SOURCE_ADAPTERS[b.data.adapter];
  const ref = adapter?.normalize(b.data.ref);
  if (!adapter || !ref) return c.json({ error: "invalid", message: "Ongeldige verwijzing (alleen https-links)." }, 400);
  return reply(c, await run(c, async (tx) => {
    if (!(await tx`select app.module_enabled(${adapter.module}) as on`)[0].on) return null;
    return (await tx`insert into gov_library.node_sources (tenant_id, node_id, adapter, system, label, ref, created_by)
      values (app.current_tenant(), ${c.req.param("id")}, ${adapter.code}, ${b.data.system}, ${b.data.label}, ${ref}, app.current_user_id())
      returning id, adapter, system, label, ref, created_at`)[0];
  }), 201);
});
library.delete("/nodes/:id/sources/:sid", async (c) => {
  if (!ids(c, "id", "sid")) return c.json(notFound, 404);
  const r = await run(c, (tx) => tx`delete from gov_library.node_sources where id = ${c.req.param("sid")}
    and node_id = ${c.req.param("id")} returning id`);
  return r?.length ? c.body(null, 204) : c.json(notFound, 404);
});

// Wie kan deze knoop nu lezen, bijdragen of beheren (uit effective_access). Alleen eigenaar of access.manage.
library.get("/nodes/:id/audience", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  return reply(c, await run(c, async (tx) => {
    // access.manage ziet effective_access van de hele tenant; een knoop van een andere tenant bestaat daar niet.
    if (!(await tx`select gov_library.can(${c.req.param("id")}, 'own') or (app.has_permission('access.manage') and exists
      (select 1 from gov_library.effective_access where node_id = ${c.req.param("id")})) as ok`)[0].ok) return null;
    return tx`select user_id, name, permission from gov_library.node_audience(${c.req.param("id")})`;
  }));
});

// Keuzelijsten om zichtbaarheid toe te kennen: personen, groepen, rollen, afdelingen, niveaus.
// Alleen voor wie ergens eigenaar is of access.manage heeft; anders 404.
library.get("/directory", async (c) => reply(c, await run(c, async (tx) => {
  const [{ ok }] = await tx`select app.has_permission('access.manage') or exists (select 1 from gov_library.effective_access
    where user_id = app.current_user_id() and permission = 'own') as ok`;
  if (!ok) return null;
  const [users, groups, roles, departments, levels] = await Promise.all([
    tx`select id, coalesce(display_name, email) as name from app.users where status = 'active' order by 2`,
    tx`select id, name from app.groups order by name`,
    tx`select id, name from app.roles order by name`,
    tx`select id, name, parent_id from app.departments order by name`,
    tx`select id, name, rank from app.org_levels order by rank`]);
  return { users, groups, roles, departments, levels };
})));

library.delete("/nodes/:id/grants/:gid", async (c) => {
  if (!ids(c, "id", "gid")) return c.json(notFound, 404);
  const r = await run(c, (tx) => tx`delete from gov_library.grants where id = ${c.req.param("gid")}
    and node_id = ${c.req.param("id")} returning id`);
  return r?.length ? c.body(null, 204) : c.json(notFound, 404);
});

// ---------------------------------------------------------------------------
// Meldingen (bel): afgeleid uit voorstellen, reviewdatum en besluiten, laatste 30 dagen. Alleen wat deze
// gebruiker mag zien: voorstel/review voor wie eigenaar is, besluit voor de voorsteller. Een titel staat er
// alleen bij als de gebruiker de pagina (nog) mag lezen.
// ---------------------------------------------------------------------------
library.get("/notifications", async (c) => reply(c, await run(c, async (tx) => {
  const items = await tx`
    with ev as (
      select 'proposal_new' as kind, n.id as node_id, n.title, v.version, v.created_at as at, null::text as detail, u.display_name as actor
      from gov_library.node_versions v join gov_library.nodes n on n.id = v.node_id
      left join app.users u on u.id = v.created_by
      where v.status = 'proposed' and v.created_by is distinct from app.current_user_id() and gov_library.can(n.id, 'own')
        and v.created_at > now() - interval '30 days'
      union all
      select 'review_due', n.id, n.title, v.version, v.reviewed_at + n.review_interval, null, null
      from gov_library.nodes n join gov_library.node_versions v on v.node_id = n.id and v.status = 'published'
      where n.review_interval is not null and v.reviewed_at + n.review_interval < now() and gov_library.can(n.id, 'own')
      union all
      select case when v.status = 'rejected' then 'proposal_rejected' else 'proposal_approved' end,
             case when gov_library.can(n.id, 'read') or gov_library.can(n.id, 'contribute') then n.id end,
             case when gov_library.can(n.id, 'read') or gov_library.can(n.id, 'contribute') then n.title end,
             v.version, v.decided_at, case when v.status = 'rejected' then v.review_note end, null
      from gov_library.node_versions v join gov_library.nodes n on n.id = v.node_id
      where v.created_by = app.current_user_id() and v.decided_at > now() - interval '30 days'
        and v.reviewed_by is distinct from v.created_by)
    select kind, node_id, title, version, at, detail, actor,
           at > coalesce((select seen_at from app.notification_state where user_id = app.current_user_id()), '-infinity') as unread
    from ev order by at desc limit 30`;
  return { items, unread: items.filter((i) => i.unread).length };
})));

// Alles als gelezen markeren.
library.post("/notifications/seen", async (c) => {
  await run(c, (tx) => tx`insert into app.notification_state (tenant_id, user_id, seen_at)
    values (app.current_tenant(), app.current_user_id(), now())
    on conflict (tenant_id, user_id) do update set seen_at = now()`);
  return c.body(null, 204);
});
