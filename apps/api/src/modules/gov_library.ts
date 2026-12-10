// Governance-module 'gov_library': kasten, boeken, pagina's (schema gov_library).
import type { GovernanceModule, Page } from "./types.js";

export const govLibrary: GovernanceModule = {
  code: "gov_library",

  // Organisatiebrede kasten eerst: die gelden voor iedereen.
  // Elk item noemt zijn laag (Bibliotheek, Kast, Proces, Taak, Stap; namen per tenant).
  list: (tx, parent) => (parent
    ? tx`select n.id, n.title, l.name as level, l.position from gov_library.nodes n join gov_library.level_types l on l.id = n.level_type_id
           where n.parent_id = ${parent} order by n.title`
    : tx`select n.id, n.title, l.name as level, l.position, n.org_wide from gov_library.nodes n join gov_library.level_types l on l.id = n.level_type_id
           where n.parent_id is null or not exists (select 1 from gov_library.nodes p where p.id = n.parent_id)
           order by n.org_wide desc, l.position, n.title`) as never,

  async get(tx, id) {
    // Pagina-type is het contract; de rij levert precies die kolommen.
    const [p] = await tx`
      select n.id, n.title, v.version, v.content, u.display_name as owner
      from gov_library.nodes n
      left join gov_library.node_versions v on v.node_id = n.id and v.status = 'published'
      left join app.users u on u.id = n.owner_user_id
      where n.id = ${id}`;
    if (!p) return null;
    // Pad tot zover de gebruiker het mag zien (RLS stopt de klim bij een onzichtbare ouder).
    const trail = await tx`
      with recursive up as (
        select id, parent_id, title, level_type_id, 0 as d from gov_library.nodes where id = ${id}
        union all select n.id, n.parent_id, n.title, n.level_type_id, up.d + 1 from gov_library.nodes n join up on n.id = up.parent_id)
      select up.id, up.title, l.name as level, l.position from up join gov_library.level_types l on l.id = up.level_type_id order by up.d desc`;
    const sources = await tx`select system, label, ref from gov_library.node_sources where node_id = ${id} order by created_at`;
    const [{ ow }] = await tx`
      with recursive up as (select id, parent_id, org_wide, inherit from gov_library.nodes where id = ${id}
        union all select n.id, n.parent_id, n.org_wide, n.inherit from gov_library.nodes n join up on n.id = up.parent_id and up.inherit)
      select coalesce(bool_or(org_wide), false) as ow from up`;
    return { ...(p as object), level: trail[trail.length - 1]?.level ?? null, position: trail[trail.length - 1]?.position ?? null, org_wide: ow,
      path: trail.map((r) => r.title as string), trail, sources } as never;
  },

  async addVersion(tx, id, content, status, note) {
    if (!(await tx`select gov_library.can(${id}, 'contribute') as ok`)[0].ok) return null;
    await tx`select pg_advisory_xact_lock(hashtext(${id}))`;   // volgnummer zonder race
    const [{ next }] = await tx`select coalesce(max(version), 0) + 1 as next from gov_library.node_versions where node_id = ${id}`;
    return (await tx`insert into gov_library.node_versions (tenant_id, node_id, version, status, content, created_by, note)
      values (app.current_tenant(), ${id}, ${next}, ${status}, ${tx.json(content as never)}, app.current_user_id(), ${note ?? null})
      returning version, status`)[0] as never;
  },

  search(tx, query, limit) {
    const like = `%${query.replace(/[\\%_]/g, (m) => "\\" + m)}%`;
    return tx`
      select n.id, n.title
      from gov_library.nodes n
      join gov_library.node_versions v on v.node_id = n.id and v.status = 'published'
      where n.title ilike ${like} or v.content::text ilike ${like}
      order by (n.title ilike ${like}) desc, n.title
      limit ${limit}` as never;
  },

  async guardrails(tx, limit) {
    // Alle knopen onder een organisatiebrede kast (overerving stopt bij inherit=false), met goedgekeurde inhoud.
    const rows = await tx`
      with recursive ow as (
        select id, array[title] as path from gov_library.nodes where org_wide
        union all select n.id, ow.path || n.title from gov_library.nodes n join ow on n.parent_id = ow.id where n.inherit)
      select n.id, n.title, v.version, v.content, ow.path, true as org_wide,
             coalesce((select jsonb_agg(jsonb_build_object('system', s.system, 'label', s.label, 'ref', s.ref) order by s.created_at)
                       from gov_library.node_sources s where s.node_id = n.id), '[]') as sources
      from ow join gov_library.nodes n on n.id = ow.id
      left join gov_library.node_versions v on v.node_id = n.id and v.status = 'published'
      where v.version is not null or exists (select 1 from gov_library.node_sources s where s.node_id = n.id)
      order by ow.path
      limit ${limit}`;
    return rows as never;
  },

  async relevant(tx, terms, limit, exclude) {
    if (!terms.length) return [];
    // Score: treffer in titel telt 3, in inhoud 1, per zoekterm. Fase 2 vervangt dit door hybride zoeken + reranker.
    const pats = terms.map((t) => `%${t.replace(/[\\%_]/g, (m) => "\\" + m)}%`);
    const top = await tx`
      select n.id from gov_library.nodes n
      join gov_library.node_versions v on v.node_id = n.id and v.status = 'published'
      cross join lateral (select sum((case when n.title ilike p then 3 else 0 end) + (case when v.content::text ilike p then 1 else 0 end)) as score
                          from unnest(${pats}::text[]) p) s
      where s.score > 0 and not (n.id = any(${exclude}::uuid[]))
      order by s.score desc, n.title
      limit ${limit}`;
    const pages: Page[] = [];
    for (const { id } of top) { const p = await this.get(tx, id as string); if (p) pages.push(p); }
    return pages;
  },

  async titles(tx, ids) {
    if (!ids.length) return new Map();
    const rows = await tx`select id, title from gov_library.nodes where id = any(${ids}::uuid[])`;
    return new Map(rows.map((r) => [r.id as string, r.title as string]));
  },

  // effective_access is leesbaar voor access.manage, knopen alleen met eigen leesrecht (beheerder is geen
  // lezer). Titels die de beheerder zelf niet mag zien blijven leeg (null): alleen id en recht.
  accessOf: (tx, userId) => tx`
    select ea.node_id as id, n.title,
           case max(case ea.permission when 'own' then 3 when 'contribute' then 2 else 1 end)
             when 3 then 'own' when 2 then 'contribute' else 'read' end as permission
    from gov_library.effective_access ea left join gov_library.nodes n on n.id = ea.node_id
    where ea.user_id = ${userId}
    group by ea.node_id, n.title order by n.title nulls last` as never,
};
