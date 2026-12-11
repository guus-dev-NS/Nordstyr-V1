// Referentiemodule 'ref_data': richtlijnengroepen met onderwerpen (HR, legal, compliance, merk). Iedereen in de
// tenant leest gepubliceerde inhoud (RLS); AI krijgt dit als guardrails vóór afdelingskennis.
import type { Tx } from "../db.js";
import type { Page, ReferenceModule } from "./types.js";

const pages = (tx: Tx, limit: number, id?: string) => tx`
  select i.id, i.title, 'Richtlijnen & bronnen' as level, v.version, v.content, u.display_name as owner,
         array[c.name, i.title] as path, c.category,
         coalesce((select jsonb_agg(jsonb_build_object('system', s.system, 'label', s.label, 'ref', s.ref) order by s.created_at)
                   from ref_data.sources s where s.item_id = i.id), '[]') as sources
  from ref_data.items i
  join ref_data.cabinets c on c.id = i.cabinet_id
  left join ref_data.item_versions v on v.item_id = i.id and v.status = 'published'
  left join app.users u on u.id = coalesce(i.owner_user_id, c.owner_user_id)
  where (v.version is not null or exists (select 1 from ref_data.sources s where s.item_id = i.id))
    ${id ? tx`and i.id = ${id}` : tx``}
  order by c.name, i.title
  limit ${limit}`;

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
  async titles(tx, ids) {
    if (!ids.length) return new Map();
    const rows = await tx`select id, title from ref_data.items where id = any(${ids}::uuid[])`;
    return new Map(rows.map((r) => [r.id as string, r.title as string]));
  },
};
