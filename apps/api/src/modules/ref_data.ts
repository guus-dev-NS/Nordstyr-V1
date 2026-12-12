// Referentiemodule 'ref_data': richtlijnengroepen met onderwerpen (HR, legal, compliance, merk). Iedereen in de
// tenant leest gepubliceerde inhoud (RLS); AI krijgt dit als guardrails vóór afdelingskennis.
import type { Tx } from "../db.js";
import type { DocumentPage, Page, ReferenceModule } from "./types.js";

const CHUNK = 1500;            // passage voor AI: ongeveer een halve pagina
const DOC_CANDIDATES = 10;     // documenten waarin we passages zoeken

/** Tekst in passages van ~CHUNK tekens, bij voorkeur op alinea's; een kop gaat mee met de alinea erna. */
export function chunksOf(text: string, size = CHUNK): string[] {
  const out: string[] = [];
  let cur = "";
  for (const para of text.split(/\n{2,}/)) {
    for (let i = 0; i < para.length; i += size) {
      const piece = para.slice(i, i + size);
      if (cur && cur.length + piece.length + 2 > size) { out.push(cur); cur = ""; }
      cur = cur ? `${cur}\n\n${piece}` : piece;
    }
  }
  if (cur) out.push(cur);
  return out;
}

const docRows = (tx: Tx) => tx`
  select d.id, d.item_id, d.file_name, t.text, t.truncated, i.title as item, c.name as cabinet, c.id as cabinet_id,
         u.display_name as owner
  from ref_data.document_texts t
  join ref_data.documents d on d.id = t.document_id
  join ref_data.items i on i.id = d.item_id
  join ref_data.cabinets c on c.id = i.cabinet_id
  left join app.users u on u.id = coalesce(i.owner_user_id, c.owner_user_id)
  where t.status = 'ok'`;
const docPage = (r: Record<string, unknown>, text: string, n?: number): DocumentPage => ({
  id: r.id as string, item_id: r.item_id as string, file_name: r.file_name as string,
  title: n === undefined ? (r.file_name as string) : `${r.file_name} (deel ${n + 1})`, level: "Document", version: null,
  owner: (r.owner as string | null) ?? null, path: [r.cabinet as string, r.item as string, r.file_name as string],
  // Kruimelpad (kast, onderwerp): regels voor wat AI krijgt op een kast of onderwerp gelden ook voor het document.
  trail: [{ id: r.cabinet_id as string, title: r.cabinet as string, level: "Richtlijnen & bronnen", position: 1 },
          { id: r.item_id as string, title: r.item as string, level: "Onderwerp", position: 2 }],
  content: { format: "markdown", text } });

const pages = (tx: Tx, limit: number, id?: string) => tx`
  select i.id, i.title, 'Richtlijnen & bronnen' as level, v.version, v.content, u.display_name as owner,
         array[c.name, i.title] as path, c.category,
         jsonb_build_array(jsonb_build_object('id', c.id, 'title', c.name, 'level', 'Richtlijnen & bronnen', 'position', 1),
                           jsonb_build_object('id', i.id, 'title', i.title, 'level', 'Onderwerp', 'position', 2)) as trail,
         coalesce((select jsonb_agg(jsonb_build_object('system', s.system, 'label', s.label, 'ref', s.ref) order by s.created_at)
                   from ref_data.sources s where s.item_id = i.id), '[]') as sources,
         coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'file_name', d.file_name) order by d.created_at)
                   from ref_data.documents d join ref_data.document_texts t on t.document_id = d.id and t.status = 'ok'
                   where d.item_id = i.id), '[]') as documents
  from ref_data.items i
  join ref_data.cabinets c on c.id = i.cabinet_id
  left join ref_data.item_versions v on v.item_id = i.id and v.status = 'published'
  left join app.users u on u.id = coalesce(i.owner_user_id, c.owner_user_id)
  where (v.version is not null or exists (select 1 from ref_data.sources s where s.item_id = i.id)
         or exists (select 1 from ref_data.documents d where d.item_id = i.id))
    ${id ? tx`and i.id = ${id}` : tx``}
  order by c.name, i.title
  limit ${limit}`;

const textOfPage = (p: Page) => ((p.content as { text: string }).text).toLowerCase();

export const refData: ReferenceModule = {
  code: "ref_data",
  guardrails: (tx, limit) => pages(tx, limit) as never,
  async get(tx, id) {
    const [p] = await pages(tx, 1, id);
    return (p ?? null) as Page | null;
  },
  async owns(tx) {
    const [{ ok }] = await tx`select exists (select 1 from ref_data.cabinets where owner_user_id = app.current_user_id())
      or exists (select 1 from ref_data.items where owner_user_id = app.current_user_id()) as ok`;
    return ok as boolean;
  },
  async graph(tx) {
    const rows = await tx`select i.id, i.title, i.kind, c.id as gid, c.name as gname from ref_data.items i
      join ref_data.cabinets c on c.id = i.cabinet_id order by c.name, i.title limit 5000`;
    return rows.map((r) => ({ id: r.id, parent_id: null, title: r.title,
      type: r.kind === "topic" ? "reference" : r.kind, group: { id: r.gid, name: r.gname } }));
  },
  async titles(tx, ids) {
    if (!ids.length) return new Map();
    const rows = await tx`select id, title from ref_data.items where id = any(${ids}::uuid[])
      union all select d.id, i.title || ' › ' || d.file_name from ref_data.documents d join ref_data.items i on i.id = d.item_id
      where d.id = any(${ids}::uuid[])
      union all select id, name from ref_data.cabinets where id = any(${ids}::uuid[])`;
    return new Map(rows.map((r) => [r.id as string, r.title as string]));
  },
  // Voorselectie in de database (naam of tekst bevat een zoekterm, RLS: alleen eigen tenant), daarna passages
  // knippen; context.ts rangschikt ze met dezelfde weging als pagina's.
  async documentExcerpts(tx, stems, limit) {
    if (!stems.length || limit < 1) return [];
    const pats = stems.map((t) => `%${t.replace(/[\\%_]/g, (m) => "\\" + m)}%`);
    const rows = await tx`${docRows(tx)} and (d.file_name ilike any(${pats}::text[]) or t.text ilike any(${pats}::text[]))
      order by d.created_at desc limit ${DOC_CANDIDATES}`;
    return rows.flatMap((r) => chunksOf(r.text as string).map((part, n) => docPage(r, part, n))
      .filter((p) => stems.some((s) => textOfPage(p).includes(s) || p.file_name.toLowerCase().includes(s))));
  },
  async document(tx, id, maxChars) {
    const [r] = await tx`${docRows(tx)} and d.id = ${id}`;
    if (!r) return null;
    const full = r.text as string;
    return { ...docPage(r, full.slice(0, maxChars)), truncated: full.length > maxChars || (r.truncated as boolean) };
  },
};
