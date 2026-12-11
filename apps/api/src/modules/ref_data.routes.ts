// Beheer-API van module 'ref_data' op /v1/reference (Instellingen > Richtlijnen & bronnen). Rechten dwingt de database af:
// kasten alleen access.manage; onderwerpen eigenaar van de afdeling of access.manage; publiceren, afwijzen en bronnen
// alleen de eigenaar van het onderwerp; iedereen leest gepubliceerd en mag een voorstel indienen.
// Geweigerd of onbekend = 404. Module uit = de hele API bestaat niet.
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Identity } from "../auth.js";
import { withContext, type Tx } from "../db.js";
import { SOURCE_ADAPTERS } from "../sources/registry.js";

type Env = { Variables: { identity: Identity } };
export const reference = new Hono<Env>();

const uuid = z.uuid();
const notFound = { error: "not_found" } as const;
const body = async <S extends z.ZodType>(c: Context<Env>, s: S) => s.safeParse(await c.req.json().catch(() => null));
const ids = (c: Context<Env>, ...keys: string[]) => keys.every((k) => uuid.safeParse(c.req.param(k)).success);

async function run<T>(c: Context<Env>, fn: (tx: Tx) => Promise<T>): Promise<T | null> {
  try {
    return await withContext(c.get("identity").tenantId, c.get("identity").userId, fn);
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "42501" && /row-level security/.test((e as Error).message)) return null;
    if (code === "23503") return null;   // onbekende eigenaar of kast (andere tenant) = 404
    throw e;
  }
}
const reply = (c: Context<Env>, r: unknown, status: 200 | 201 = 200) =>
  r === null || r === undefined ? c.json(notFound, 404) : c.json(r, status);
const isDup = (e: unknown) => (e as { code?: string }).code === "23505";

reference.use("*", async (c, next) => {
  const on = await run(c, async (tx) => (await tx`select app.module_enabled('ref_data') as on`)[0].on as boolean);
  if (!on) return c.json(notFound, 404);
  await next();
});

// ---------------------------------------------------------------------------
// Richtlijnengroepen
// ---------------------------------------------------------------------------
const Category = z.enum(["hr", "legal", "compliance", "brand", "other"]);
const NewCabinet = z.object({ name: z.string().trim().min(1).max(200), category: Category.default("other"),
  description: z.string().max(2000).nullable().optional(), owner_user_id: uuid });
const EditCabinet = NewCabinet.partial();

reference.get("/cabinets", async (c) => reply(c, await run(c, async (tx) => ({
  can_manage: (await tx`select app.has_permission('access.manage') as ok`)[0].ok as boolean,
  cabinets: await tx`
    select c.id, c.name, c.category, c.description, c.owner_user_id, coalesce(u.display_name, u.email) as owner,
           c.owner_user_id = app.current_user_id() as owns,
           (select count(*)::int from ref_data.items i where i.cabinet_id = c.id) as items
    from ref_data.cabinets c left join app.users u on u.id = c.owner_user_id
    order by c.name`,
}))));

reference.post("/cabinets", async (c) => {
  const b = await body(c, NewCabinet);
  if (!b.success) return c.json({ error: "invalid" }, 400);
  const d = b.data;
  try {
    return reply(c, await run(c, async (tx) => (await tx`
      insert into ref_data.cabinets (tenant_id, name, category, description, owner_user_id)
      values (app.current_tenant(), ${d.name}, ${d.category}, ${d.description ?? null}, ${d.owner_user_id})
      returning id, name, category, description, owner_user_id`)[0]), 201);
  } catch (e) { if (isDup(e)) return c.json({ error: "duplicate", message: "Er is al een afdeling met deze naam." }, 409); throw e; }
});

reference.patch("/cabinets/:id", async (c) => {
  const b = await body(c, EditCabinet);
  if (!ids(c, "id") || !b.success) return c.json({ error: "invalid" }, 400);
  const d = b.data;
  try {
    return reply(c, await run(c, async (tx) => (await tx`
      update ref_data.cabinets set name = coalesce(${d.name ?? null}, name), category = coalesce(${d.category ?? null}, category),
        description = ${d.description === undefined ? tx`description` : d.description},
        owner_user_id = coalesce(${d.owner_user_id ?? null}::uuid, owner_user_id)
      where id = ${c.req.param("id")} returning id, name, category, description, owner_user_id`)[0]));
  } catch (e) { if (isDup(e)) return c.json({ error: "duplicate", message: "Er is al een afdeling met deze naam." }, 409); throw e; }
});

reference.delete("/cabinets/:id", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  const r = await run(c, (tx) => tx`delete from ref_data.cabinets where id = ${c.req.param("id")} returning id`);
  return r?.length ? c.body(null, 204) : c.json(notFound, 404);
});

// ---------------------------------------------------------------------------
// Onderwerpen
// ---------------------------------------------------------------------------
const NewItem = z.object({ title: z.string().trim().min(1).max(200), owner_user_id: uuid.nullable().optional() });

reference.get("/cabinets/:id/items", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  return reply(c, await run(c, async (tx) => {
    const [cab] = await tx`select id, name, category, description, owner_user_id,
        ref_data.owns_cabinet(id) or app.has_permission('access.manage') as can_edit from ref_data.cabinets where id = ${c.req.param("id")}`;
    if (!cab) return null;
    const items = await tx`
      select i.id, i.title, i.owner_user_id, coalesce(u.display_name, u.email) as owner, ref_data.owns_item(i.id) as owns,
             (select v.version from ref_data.item_versions v where v.item_id = i.id and v.status = 'published') as published_version,
             (select count(*)::int from ref_data.item_versions v where v.item_id = i.id and v.status = 'proposed') as proposals
      from ref_data.items i join ref_data.cabinets c on c.id = i.cabinet_id
      left join app.users u on u.id = coalesce(i.owner_user_id, c.owner_user_id)
      where i.cabinet_id = ${cab.id} order by i.title`;
    return { cabinet: cab, items };
  }));
});

reference.post("/cabinets/:id/items", async (c) => {
  const b = await body(c, NewItem);
  if (!ids(c, "id") || !b.success) return c.json({ error: "invalid" }, 400);
  try {
    return reply(c, await run(c, async (tx) => (await tx`
      insert into ref_data.items (tenant_id, cabinet_id, title, owner_user_id)
      values (app.current_tenant(), ${c.req.param("id")}, ${b.data.title}, ${b.data.owner_user_id ?? null})
      returning id, title, owner_user_id`)[0]), 201);
  } catch (e) { if (isDup(e)) return c.json({ error: "duplicate", message: "Dit onderwerp bestaat al in deze kast." }, 409); throw e; }
});

reference.patch("/items/:id", async (c) => {
  const b = await body(c, NewItem.partial());
  if (!ids(c, "id") || !b.success) return c.json({ error: "invalid" }, 400);
  const d = b.data;
  return reply(c, await run(c, async (tx) => (await tx`
    update ref_data.items set title = coalesce(${d.title ?? null}, title),
      owner_user_id = ${d.owner_user_id === undefined ? tx`owner_user_id` : d.owner_user_id}
    where id = ${c.req.param("id")} returning id, title, owner_user_id`)[0]));
});

reference.delete("/items/:id", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  const r = await run(c, (tx) => tx`delete from ref_data.items where id = ${c.req.param("id")} returning id`);
  return r?.length ? c.body(null, 204) : c.json(notFound, 404);
});

// Eén onderwerp: gepubliceerde inhoud, zichtbare versies (eigenaar en maker zien concepten/voorstellen), bronnen.
reference.get("/items/:id", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  return reply(c, await run(c, async (tx) => {
    const [item] = await tx`
      select i.id, i.title, i.cabinet_id, c.name as cabinet, i.owner_user_id, coalesce(u.display_name, u.email) as owner,
             ref_data.owns_item(i.id) as owns
      from ref_data.items i join ref_data.cabinets c on c.id = i.cabinet_id
      left join app.users u on u.id = coalesce(i.owner_user_id, c.owner_user_id)
      where i.id = ${c.req.param("id")}`;
    if (!item) return null;
    const versions = await tx`
      select v.version, v.status, v.content, v.note, v.review_note, v.created_at, v.reviewed_at,
             coalesce(u.display_name, u.email) as created_by
      from ref_data.item_versions v left join app.users u on u.id = v.created_by
      where v.item_id = ${item.id} order by v.version desc`;
    const sources = await tx`select id, adapter, system, label, ref, created_at from ref_data.sources
      where item_id = ${item.id} order by created_at`;
    return { ...item, versions, sources };
  }));
});

// ---------------------------------------------------------------------------
// Versies: concept of voorstel (iedereen), publiceren en afwijzen (eigenaar)
// ---------------------------------------------------------------------------
const Content = z.record(z.string(), z.unknown());

reference.post("/items/:id/versions", async (c) => {
  const b = await body(c, z.object({ content: Content, status: z.enum(["draft", "proposed"]).default("draft"),
    note: z.string().trim().max(2000).nullable().optional() }));
  if (!ids(c, "id") || !b.success) return c.json({ error: "invalid" }, 400);
  return reply(c, await run(c, async (tx) => {
    if (!(await tx`select 1 from ref_data.items where id = ${c.req.param("id")}`).length) return null;
    await tx`select pg_advisory_xact_lock(hashtext(${c.req.param("id")}))`;
    const [{ next }] = await tx`select ref_data.next_version(${c.req.param("id")}) as next`;
    return (await tx`insert into ref_data.item_versions (tenant_id, item_id, version, status, content, note, created_by)
      values (app.current_tenant(), ${c.req.param("id")}, ${next}, ${b.data.status}, ${tx.json(b.data.content as never)},
              ${b.data.note ?? null}, app.current_user_id())
      returning version, status`)[0];
  }), 201);
});

reference.post("/items/:id/versions/:v/publish", async (c) => {
  const v = Number(c.req.param("v"));
  if (!ids(c, "id") || !Number.isInteger(v)) return c.json(notFound, 404);
  return reply(c, await run(c, async (tx) => {
    if (!(await tx`select ref_data.owns_item(${c.req.param("id")}) as ok`)[0].ok) return null;
    const [target] = await tx`select status from ref_data.item_versions where item_id = ${c.req.param("id")} and version = ${v}`;
    if (!target || !["draft", "proposed"].includes(target.status)) return null;
    await tx`update ref_data.item_versions set status = 'superseded' where item_id = ${c.req.param("id")} and status = 'published'`;
    return (await tx`update ref_data.item_versions set status = 'published', reviewed_at = now(), reviewed_by = app.current_user_id()
      where item_id = ${c.req.param("id")} and version = ${v} returning version, status, reviewed_at`)[0];
  }));
});

reference.post("/items/:id/versions/:v/reject", async (c) => {
  const b = await body(c, z.object({ reason: z.string().trim().min(1).max(2000) }));
  const v = Number(c.req.param("v"));
  if (!ids(c, "id") || !Number.isInteger(v)) return c.json(notFound, 404);
  if (!b.success) return c.json({ error: "invalid" }, 400);
  return reply(c, await run(c, async (tx) => {
    if (!(await tx`select ref_data.owns_item(${c.req.param("id")}) as ok`)[0].ok) return null;
    return (await tx`update ref_data.item_versions set status = 'rejected', review_note = ${b.data.reason},
        reviewed_at = now(), reviewed_by = app.current_user_id()
      where item_id = ${c.req.param("id")} and version = ${v} and status = 'proposed'
      returning version, status, review_note`)[0];
  }));
});

// ---------------------------------------------------------------------------
// Bronnen (adapter per soort; nu alleen 'link', live ophalen volgt in fase 2 achter dezelfde adapter)
// ---------------------------------------------------------------------------
const NewSource = z.object({ adapter: z.string().default("link"), system: z.string().trim().min(1).max(100),
  label: z.string().trim().min(1).max(200), ref: z.string().trim().min(1).max(2000) });

reference.post("/items/:id/sources", async (c) => {
  const b = await body(c, NewSource);
  if (!ids(c, "id") || !b.success) return c.json({ error: "invalid" }, 400);
  const adapter = SOURCE_ADAPTERS[b.data.adapter];
  const ref = adapter?.normalize(b.data.ref);
  if (!adapter || !ref) return c.json({ error: "invalid", message: "Ongeldige verwijzing (alleen https-links)." }, 400);
  return reply(c, await run(c, async (tx) => {
    if (!(await tx`select app.module_enabled(${adapter.module}) as on`)[0].on) return null;
    return (await tx`insert into ref_data.sources (tenant_id, item_id, adapter, system, label, ref, created_by)
      values (app.current_tenant(), ${c.req.param("id")}, ${adapter.code}, ${b.data.system}, ${b.data.label}, ${ref}, app.current_user_id())
      returning id, adapter, system, label, ref, created_at`)[0];
  }), 201);
});

reference.delete("/items/:id/sources/:sid", async (c) => {
  if (!ids(c, "id", "sid")) return c.json(notFound, 404);
  const r = await run(c, (tx) => tx`delete from ref_data.sources where id = ${c.req.param("sid")}
    and item_id = ${c.req.param("id")} returning id`);
  return r?.length ? c.body(null, 204) : c.json(notFound, 404);
});
