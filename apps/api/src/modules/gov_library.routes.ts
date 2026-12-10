// Beheer-API van governance-module 'gov_library' op /v1/library: indeling, knopen, versies met
// goedkeuren, toekenningen en reviewcyclus. Rechten dwingt de database af (RLS + gov_library.can);
// geen recht of onbekend = 404, zodat bestaan niet lekt. Module uit = de hele API bestaat niet.
import { Hono, type Context } from "hono";
import { z } from "zod";
import { govLibrary } from "./gov_library.js";
import { MAX_IMPORT_BYTES, toMarkdown } from "../capture/extract.js";
import { resolveModel, toMarkdownPage, type ModelConfig } from "../capture/model.js";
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
// Indeling (Kast, Boek, Hoofdstuk, ...): iedereen leest, access.manage beheert
// ---------------------------------------------------------------------------
const LevelType = z.object({ name: z.string().trim().min(1).max(100), position: z.int().min(1).max(20) });

library.get("/level-types", async (c) => reply(c, await run(c, (tx) =>
  tx`select id, name, position, is_fixed from gov_library.level_types order by position`)));
// Afdelingen waarin deze gebruiker een kast (bovenste laag) mag aanmaken: node.own in die afdeling.
library.get("/owned-departments", async (c) => reply(c, await run(c, (tx) =>
  tx`select id, name from app.departments where app.has_permission('node.own', id) order by name`)));
library.post("/level-types", async (c) => {
  const b = await body(c, LevelType);
  if (!b.success) return c.json({ error: "invalid" }, 400);
  return reply(c, await run(c, async (tx) => (await tx`insert into gov_library.level_types (tenant_id, name, position)
    values (app.current_tenant(), ${b.data.name}, ${b.data.position}) returning id, name, position`)[0]), 201);
});
library.patch("/level-types/:id", async (c) => {
  const b = await body(c, LevelType.partial());
  if (!ids(c, "id") || !b.success) return c.json({ error: "invalid" }, 400);
  return reply(c, await run(c, async (tx) => (await tx`update gov_library.level_types set
    name = coalesce(${b.data.name ?? null}, name), position = coalesce(${b.data.position ?? null}::int, position)
    where id = ${c.req.param("id")} returning id, name, position`)[0]));
});
library.delete("/level-types/:id", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  const r = await run(c, (tx) => tx`delete from gov_library.level_types where id = ${c.req.param("id")} returning id`);
  return r?.length ? c.body(null, 204) : c.json(notFound, 404);
});

// ---------------------------------------------------------------------------
// Knopen. Maker wordt eigenaar. Afdeling/niveau leeg = erft van boven.
// ---------------------------------------------------------------------------
const Node = z.object({
  parent_id: uuid.nullable().optional(),
  level_type_id: uuid,
  title: z.string().trim().min(1).max(300),
  department_id: uuid.nullable().optional(),
  org_level_id: uuid.nullable().optional(),
  inherit: z.boolean().optional(),
  visible_upward: z.boolean().optional(),
  review_days: z.int().min(1).max(3650).nullable().optional(),
  org_wide: z.boolean().optional(),   // alleen bovenste laag; aanzetten vereist access.manage (database)
});
const nodeCols = (tx: Tx) => tx`id, parent_id, level_type_id, title, owner_user_id, department_id, org_level_id,
  inherit, visible_upward, org_wide, extract(day from review_interval)::int as review_days`;

library.post("/nodes", async (c) => {
  const b = await body(c, Node);
  if (!b.success) return c.json({ error: "invalid" }, 400);
  const d = b.data;
  return reply(c, await run(c, async (tx) => (await tx`
    insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id, department_id, org_level_id,
                                   inherit, visible_upward, review_interval, org_wide)
    values (app.current_tenant(), ${d.parent_id ?? null}, ${d.level_type_id}, ${d.title}, app.current_user_id(),
            ${d.department_id ?? null}, ${d.org_level_id ?? null}, ${d.inherit ?? true}, ${d.visible_upward ?? true},
            ${d.review_days ?? null}::int * interval '1 day', ${d.org_wide ?? false})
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
      org_wide = coalesce(${d.org_wide ?? null}::boolean, org_wide),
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
  tx`select id, title, parent_id from gov_library.nodes where gov_library.can(id, 'own') order by title`)));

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
    (select settings->'extraction' from app.tenants where id = app.current_tenant()) as cfg`)[0]);
  if (!ctx?.ok) return c.json(notFound, 404);
  const name = file.name.slice(0, 200);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const r = await toMarkdown(name, bytes);
  if (!r.ok) return c.json({ error: r.error }, r.error === "unsupported" ? 415 : 422);
  let text = r.text, note = `Geïmporteerd uit ${name}`;
  const model = form?.get("structure") === "0" ? null : resolveModel(ctx.cfg as ModelConfig);
  if (model) {
    try {
      const page = toMarkdownPage(await model.extract(r.text, name));
      if (page) { text = page; note += `, gestructureerd met ${model.name}`; }
    } catch (e) {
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
  tx`select n.id, n.title from gov_library.nodes n where gov_library.can(n.id, 'contribute') order by n.title`)));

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
