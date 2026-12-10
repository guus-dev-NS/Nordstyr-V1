// Audit trail voor de tenant (recht audit.read): wie wijzigde wat en wanneer, filterbaar, als JSON of CSV.
// De database schrijft alles via triggers (append-only); RLS geeft alleen rijen van de eigen tenant.
// Beheerder is niet automatisch lezer: in rijen van moduletabellen (bibliotheekinhoud) worden
// inhoudsvelden afgeschermd, alleen dát ze wijzigden blijft zichtbaar.
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Identity } from "./auth.js";
import { withContext } from "./db.js";

type Env = { Variables: { identity: Identity } };
export const audit = new Hono<Env>();

const MASKED = new Set(["content", "title", "note", "review_note", "file_name", "storage_path"]);
const HIDDEN = "(afgeschermd)";
const MAX_CSV = 5000;

const Query = z.object({
  table: z.string().regex(/^[a-z_]+\.[a-z_]+$/).optional(),
  actor: z.uuid().optional(),
  object: z.string().max(100).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  before: z.uuid().optional(),   // cursor: id van de laatste rij (tijdstippen binnen één transactie zijn gelijk)
  limit: z.coerce.number().int().min(1).max(200).default(100),
  format: z.enum(["json", "csv"]).default("json"),
});

type Row = { id: string; at: Date; action: string; object_table: string; object_id: string | null;
  actor_user_id: string | null; actor: string | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null };

const mask = (table: string, r: Record<string, unknown> | null) =>
  r && !table.startsWith("app.") ? Object.fromEntries(Object.entries(r).map(([k, v]) => [k, MASKED.has(k) && v != null ? HIDDEN : v])) : r;

/** Velden die bij een update echt veranderden (bij insert/delete: leeg). */
const changedKeys = (b: Record<string, unknown> | null, a: Record<string, unknown> | null) =>
  b && a ? Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])) : [];

const shape = (r: Row) => ({
  id: r.id, at: r.at, action: r.action, table: r.object_table, object_id: r.object_id,
  actor_id: r.actor_user_id, actor: r.actor, changed: changedKeys(r.before, r.after),
  before: mask(r.object_table, r.before), after: mask(r.object_table, r.after),
});

const csvCell = (v: unknown) => {
  const s = v == null ? "" : typeof v === "string" ? v : JSON.stringify(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

audit.get("/", async (c: Context<Env>) => {
  const q = Query.safeParse(c.req.query());
  if (!q.success) return c.json({ error: "invalid" }, 400);
  const f = q.data;
  const limit = f.format === "csv" ? MAX_CSV : f.limit;
  const rows = await withContext(c.get("identity").tenantId, c.get("identity").userId, async (tx) => {
    if (!(await tx`select app.has_permission('audit.read') as ok`)[0].ok) return null;
    return tx<Row[]>`
      select a.id, a.at, a.action, a.object_table, a.object_id, a.actor_user_id,
             coalesce(u.display_name, u.email) as actor, a.before, a.after
      from app.audit_log a left join app.users u on u.id = a.actor_user_id
      where true
        ${f.table ? tx`and a.object_table = ${f.table}` : tx``}
        ${f.actor ? tx`and a.actor_user_id = ${f.actor}` : tx``}
        ${f.object ? tx`and a.object_id = ${f.object}` : tx``}
        ${f.from ? tx`and a.at >= ${f.from}::date` : tx``}
        ${f.to ? tx`and a.at < ${f.to}::date + 1` : tx``}
        ${f.before ? tx`and (a.at, a.id) < (select b.at, b.id from app.audit_log b where b.id = ${f.before})` : tx``}
      order by a.at desc, a.id desc
      limit ${limit}`;
  });
  if (!rows) return c.json({ error: "not_found" }, 404);   // geen audit.read: bestaat niet
  const items = rows.map(shape);
  if (f.format === "csv") {
    const head = ["tijdstip", "actie", "tabel", "object", "door", "gewijzigd", "voor", "na"];
    const lines = items.map((i) => [new Date(i.at).toISOString(), i.action, i.table, i.object_id, i.actor ?? i.actor_id ?? "systeem",
      i.changed.join(" "), i.before, i.after].map(csvCell).join(","));
    c.header("content-type", "text/csv; charset=utf-8");
    c.header("content-disposition", `attachment; filename="audit-${new Date().toISOString().slice(0, 10)}.csv"`);
    return c.body("﻿" + [head.join(","), ...lines].join("\r\n"));
  }
  return c.json({ items, next: rows.length === limit ? rows[rows.length - 1].id : null });
});

// Filterkeuzes: tabellen en actoren die in het log voorkomen.
audit.get("/facets", async (c) => {
  const r = await withContext(c.get("identity").tenantId, c.get("identity").userId, async (tx) => {
    if (!(await tx`select app.has_permission('audit.read') as ok`)[0].ok) return null;
    const tables = (await tx`select distinct object_table as t from app.audit_log order by 1`).map((x) => x.t as string);
    const actors = await tx`select distinct u.id, coalesce(u.display_name, u.email) as name
      from app.audit_log a join app.users u on u.id = a.actor_user_id order by 2`;
    return { tables, actors };
  });
  return r ? c.json(r) : c.json({ error: "not_found" }, 404);
});
