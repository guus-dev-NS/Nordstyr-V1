// Beheer-API van module 'ref_data' op /v1/reference (Instellingen > Richtlijnen & bronnen). Rechten dwingt de database af:
// kasten alleen access.manage; onderwerpen eigenaar van de afdeling of access.manage; publiceren, afwijzen en bronnen
// alleen de eigenaar van het onderwerp; iedereen leest gepubliceerd en mag een voorstel indienen.
// Geweigerd of onbekend = 404. Module uit = de hele API bestaat niet.
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Identity } from "../auth.js";
import { withContext, type Tx } from "../db.js";
import { SOURCE_ADAPTERS } from "../sources/registry.js";
import { fileStore, sha256Hex } from "../capture/store.js";
import { MAX_IMPORT_BYTES, toText } from "../capture/extract.js";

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
const Category = z.enum(["hr", "legal", "compliance", "brand", "architecture", "other"]);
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
  const r = await run(c, async (tx) => {
    const paths = await tx`select d.storage_path from ref_data.documents d join ref_data.items i on i.id = d.item_id
      where i.cabinet_id = ${c.req.param("id")}`;
    const gone = await tx`delete from ref_data.cabinets where id = ${c.req.param("id")} returning id`;
    return gone.length ? paths.map((p) => p.storage_path as string) : null;
  });
  if (!r) return c.json(notFound, 404);
  await removeFiles(r);
  return c.body(null, 204);
});

// ---------------------------------------------------------------------------
// Onderwerpen
// ---------------------------------------------------------------------------
const EditItem = z.object({ title: z.string().trim().min(1).max(200), owner_user_id: uuid.nullable().optional() });
// Soort (onderwerp, systeem, dataobject) en NordStyr-vlag alleen bij aanmaken; daarna vast (database).
// Velden van systeem/dataobject staan in de versie-inhoud (zie docs/schema.md "Architectuurplaat").
const NewItem = EditItem.extend({ kind: z.enum(["topic", "system", "data_object"]).default("topic"),
  is_nordstyr: z.boolean().default(false) });

reference.get("/cabinets/:id/items", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  return reply(c, await run(c, async (tx) => {
    const [cab] = await tx`select id, name, category, description, owner_user_id,
        ref_data.owns_cabinet(id) or app.has_permission('access.manage') as can_edit from ref_data.cabinets where id = ${c.req.param("id")}`;
    if (!cab) return null;
    const items = await tx`
      select i.id, i.title, i.kind, i.is_nordstyr, i.owner_user_id, coalesce(u.display_name, u.email) as owner,
             ref_data.owns_item(i.id) as owns,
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
      insert into ref_data.items (tenant_id, cabinet_id, title, owner_user_id, kind, is_nordstyr)
      values (app.current_tenant(), ${c.req.param("id")}, ${b.data.title}, ${b.data.owner_user_id ?? null},
              ${b.data.kind}, ${b.data.is_nordstyr})
      returning id, title, kind, is_nordstyr, owner_user_id`)[0]), 201);
  } catch (e) {
    if (isDup(e)) return c.json({ error: "duplicate", message: b.data.is_nordstyr
      ? "NordStyr staat al als systeem in de lijst." : "Dit onderwerp bestaat al in deze kast." }, 409);
    throw e;
  }
});

reference.patch("/items/:id", async (c) => {
  const b = await body(c, EditItem.partial().strict());
  if (!ids(c, "id") || !b.success) return c.json({ error: "invalid" }, 400);
  const d = b.data;
  return reply(c, await run(c, async (tx) => (await tx`
    update ref_data.items set title = coalesce(${d.title ?? null}, title),
      owner_user_id = ${d.owner_user_id === undefined ? tx`owner_user_id` : d.owner_user_id}
    where id = ${c.req.param("id")} returning id, title, kind, is_nordstyr, owner_user_id`)[0]));
});

reference.delete("/items/:id", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  const r = await run(c, async (tx) => {
    const paths = await tx`select storage_path from ref_data.documents where item_id = ${c.req.param("id")}`;
    const gone = await tx`delete from ref_data.items where id = ${c.req.param("id")} returning id`;
    return gone.length ? paths.map((p) => p.storage_path as string) : null;
  });
  if (!r) return c.json(notFound, 404);
  await removeFiles(r);
  return c.body(null, 204);
});

// Eén onderwerp: gepubliceerde inhoud, zichtbare versies (eigenaar en maker zien concepten/voorstellen), bronnen.
reference.get("/items/:id", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  return reply(c, await run(c, async (tx) => {
    const [item] = await tx`
      select i.id, i.title, i.kind, i.is_nordstyr, i.cabinet_id, c.name as cabinet, i.owner_user_id,
             coalesce(u.display_name, u.email) as owner,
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
    const documents = await tx`select d.id, d.file_name, d.mime_type, d.size_bytes, d.created_at,
        coalesce(u.display_name, u.email) as created_by, coalesce(t.status, 'pending') as text_status
      from ref_data.documents d left join app.users u on u.id = d.created_by
      left join ref_data.document_texts t on t.document_id = d.id
      where d.item_id = ${item.id} order by d.created_at`;
    return { ...item, versions, sources, documents };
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

// ---------------------------------------------------------------------------
// Documenten: bestanden die hier zelf bewaard worden (pdf, docx, xlsx, md, ...), privé bucket 'reference' per tenant.
// Iedereen in de tenant downloadt; alleen de eigenaar van het onderwerp uploadt of verwijdert (RLS).
// Het type volgt uit de extensie (niet uit de browser) en downloaden is altijd een bijlage.
// ---------------------------------------------------------------------------
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;
export const DOCUMENT_TYPES: Record<string, string> = {
  pdf: "application/pdf", doc: "application/msword", rtf: "application/rtf", odt: "application/vnd.oasis.opendocument.text",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ods: "application/vnd.oasis.opendocument.spreadsheet", csv: "text/csv",
  ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odp: "application/vnd.oasis.opendocument.presentation",
  md: "text/markdown", txt: "text/plain", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
};
const docStore = () => fileStore(process.env, "reference");
// Tekst voor AI (get_context): bij upload uit het bestand gehaald. Groter dan 10 MB lezen we niet (rekentijd op Edge);
// het document blijft dan wel te downloaden. Status zegt waarom er geen tekst is.
export const MAX_TEXT_CHARS = 300_000;
export async function documentText(name: string, bytes: Uint8Array) {
  if (bytes.length > MAX_IMPORT_BYTES) return { status: "too_large", text: "", truncated: false };
  const r = await toText(name, bytes);
  if (!r.ok) return { status: r.error, text: "", truncated: false };
  return { status: "ok", text: r.text.slice(0, MAX_TEXT_CHARS), truncated: r.text.length > MAX_TEXT_CHARS };
}
async function removeFiles(paths: string[]) {
  const store = docStore();
  if (store) await Promise.all(paths.map((p) => store.remove(p)));
}

reference.post("/items/:id/documents", async (c) => {
  if (!ids(c, "id")) return c.json(notFound, 404);
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size === 0) return c.json({ error: "invalid" }, 400);
  if (file.size > MAX_DOCUMENT_BYTES) return c.json({ error: "too_large", message: "Bestand is groter dan 25 MB." }, 413);
  const name = file.name.replace(/[\\/\u0000-\u001f]/g, "_").slice(-200) || "document";
  const mime = DOCUMENT_TYPES[name.split(".").pop()?.toLowerCase() ?? ""];
  if (!mime) return c.json({ error: "unsupported", message: "Dit bestandstype wordt niet ondersteund." }, 415);
  const owns = await run(c, async (tx) => (await tx`select ref_data.owns_item(${c.req.param("id")}) as ok`)[0].ok as boolean);
  if (!owns) return c.json(notFound, 404);
  const store = docStore();
  if (!store) return c.json({ error: "storage", message: "Opslag is niet beschikbaar." }, 503);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const path = `${c.get("identity").tenantId}/${crypto.randomUUID()}`;
  await store.put(path, bytes, mime);
  try {
    const sha = await sha256Hex(bytes);
    const text = await documentText(name, bytes);
    const row = await run(c, async (tx) => {
      const [d] = await tx`insert into ref_data.documents
          (tenant_id, item_id, file_name, mime_type, size_bytes, sha256, storage_path, created_by)
        values (app.current_tenant(), ${c.req.param("id")}, ${name}, ${mime}, ${bytes.length}, ${sha}, ${path}, app.current_user_id())
        returning id, file_name, mime_type, size_bytes, created_at`;
      if (d) await tx`insert into ref_data.document_texts (tenant_id, document_id, status, text, truncated)
        values (app.current_tenant(), ${d.id}, ${text.status}, ${text.text}, ${text.truncated})`;
      return d ? { ...d, text_status: text.status } : d;
    });
    if (!row) await store.remove(path);
    return reply(c, row, 201);
  } catch (e) {
    await store.remove(path);
    throw e;
  }
});

reference.get("/items/:id/documents/:did", async (c) => {
  if (!ids(c, "id", "did")) return c.json(notFound, 404);
  const doc = await run(c, async (tx) => (await tx`select file_name, mime_type, storage_path from ref_data.documents
    where id = ${c.req.param("did")} and item_id = ${c.req.param("id")}`)[0]);
  const file = doc ? await docStore()?.get(doc.storage_path) : null;
  if (!doc || !file) return c.json(notFound, 404);
  return new Response(file.bytes as BodyInit, { headers: { "content-type": doc.mime_type,
    "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(doc.file_name)}`,
    "x-content-type-options": "nosniff", "cache-control": "private, no-store" } });
});

// Tekst opnieuw lezen uit het origineel (backfill voor documenten van vóór de tekstextractie). Alleen de eigenaar (RLS).
reference.post("/items/:id/documents/:did/text", async (c) => {
  if (!ids(c, "id", "did")) return c.json(notFound, 404);
  const doc = await run(c, async (tx) => (await tx`select d.id, d.file_name, d.storage_path from ref_data.documents d
    where d.id = ${c.req.param("did")} and d.item_id = ${c.req.param("id")} and ref_data.owns_item(d.item_id)`)[0]);
  if (!doc) return c.json(notFound, 404);
  const file = await docStore()?.get(doc.storage_path);
  if (!file) return c.json({ error: "storage", message: "Origineel niet gevonden in de opslag." }, 503);
  const text = await documentText(doc.file_name, file.bytes);
  await run(c, async (tx) => {
    await tx`delete from ref_data.document_texts where document_id = ${doc.id}`;
    await tx`insert into ref_data.document_texts (tenant_id, document_id, status, text, truncated)
      values (app.current_tenant(), ${doc.id}, ${text.status}, ${text.text}, ${text.truncated})`;
  });
  return c.json({ id: doc.id, text_status: text.status, truncated: text.truncated });
});

reference.delete("/items/:id/documents/:did", async (c) => {
  if (!ids(c, "id", "did")) return c.json(notFound, 404);
  const r = await run(c, (tx) => tx`delete from ref_data.documents where id = ${c.req.param("did")}
    and item_id = ${c.req.param("id")} returning storage_path`);
  if (!r?.length) return c.json(notFound, 404);
  await removeFiles([r[0].storage_path as string]);
  return c.body(null, 204);
});
