// Governance-module 'gov_library': kasten, boeken, pagina's (schema gov_library).
import type { GovernanceModule } from "./types.js";

export const govLibrary: GovernanceModule = {
  code: "gov_library",

  list: (tx, parent) => (parent
    ? tx`select id, title from gov_library.nodes where parent_id = ${parent} order by title`
    : tx`select id, title from gov_library.nodes n where parent_id is null
           or not exists (select 1 from gov_library.nodes p where p.id = n.parent_id) order by title`) as never,

  async get(tx, id) {
    // Pagina-type is het contract; de rij levert precies die kolommen.
    const [p] = await tx`
      select n.id, n.title, v.version, v.content, u.display_name as owner
      from gov_library.nodes n
      left join gov_library.node_versions v on v.node_id = n.id and v.status = 'published'
      left join app.users u on u.id = n.owner_user_id
      where n.id = ${id}`;
    if (!p) return null;
    const path = await tx`
      with recursive up as (
        select id, parent_id, title, 0 as d from gov_library.nodes where id = ${id}
        union all select n.id, n.parent_id, n.title, up.d + 1 from gov_library.nodes n join up on n.id = up.parent_id)
      select title from up order by d desc`;
    return { ...(p as object), path: path.map((r) => r.title as string) } as never;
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
