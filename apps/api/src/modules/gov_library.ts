// Governance-module 'gov_library': kasten, boeken, pagina's (schema gov_library).
import type { Tx } from "../db.js";
import type { GovernanceModule, Page } from "./types.js";


// Extra kolommen voor lijsten; leest alleen wat de gebruiker via RLS mag zien.
const listExtra = (tx: Tx) => tx`
  (case when exists (select 1 from gov_library.node_versions v where v.node_id = n.id and v.status = 'published'
                       and n.review_interval is not null and v.reviewed_at + n.review_interval < now()) then 'review_due'
        when exists (select 1 from gov_library.node_versions v where v.node_id = n.id and v.status = 'published') then 'published'
        when exists (select 1 from gov_library.node_versions v where v.node_id = n.id and v.status = 'proposed') then 'proposed'
        else 'draft' end) as status,
  (select v.version from gov_library.node_versions v where v.node_id = n.id and v.status = 'published') as version,
  (select u.display_name from app.users u where u.id = n.owner_user_id) as owner,
  (select d.name from app.departments d where d.id = n.department_id) as department,
  greatest(n.created_at, (select max(v.created_at) from gov_library.node_versions v where v.node_id = n.id)) as updated_at`;

export const govLibrary: GovernanceModule = {
  code: "gov_library",

  // De vaste ladder (positie 1..5, elke laag alleen de volgende als kind); namen per tenant.
  async describe(tx) {
    const rows = await tx`select position, name, child_position, has_flow from gov_library.level_types order by position`;
    return { module: "gov_library", levels: rows.map((r) => {
      const position = r.position as number;
      return { position, name: r.name as string, children: r.child_position ? [r.child_position as number] : [], has_flow: r.has_flow as boolean, org_wide: position === 1 };
    }) };
  },

  // Import: een Kast (positie 2) ontvangt een nieuw proces, een Proces (positie 3) ontvangt taken. Laagnamen per tenant.
  async importTarget(tx, id) {
    const [r] = await tx`select (select l.position from gov_library.nodes n join gov_library.level_types l on l.id = n.level_type_id where n.id = ${id}) as pos,
      (select array_agg(name order by position) from gov_library.level_types where position between 3 and 5) as names`;
    if (r?.pos !== 2 && r?.pos !== 3) return null;
    return { mode: r.pos === 2 ? "create" : "children", levels: r.names as [string, string, string] };
  },
  async applyImport(tx, proposalId, tree) {
    const [{ roots }] = await tx`select gov_library.apply_import(${proposalId}, ${tree === null ? null : tx.json(tree as never)}::jsonb) as roots`;
    return (roots as string[] | null) ?? null;
  },

  // Elk item noemt zijn laag (Bibliotheek, Kast, Proces, Taak, Stap; namen per tenant). Volgorde = sort_key, niet de titel.
  // Lijstweergave Kennisbank: status (goedgekeurd / review verlopen / voorstel / concept), eigenaar, afdeling en laatst bijgewerkt.
  list: (tx, parent) => (parent
    ? tx`select n.id, n.title, l.name as level, l.position, ${listExtra(tx)} from gov_library.nodes n join gov_library.level_types l on l.id = n.level_type_id
           where n.parent_id = ${parent} order by n.sort_key`
    : tx`select n.id, n.title, l.name as level, l.position, ${listExtra(tx)} from gov_library.nodes n join gov_library.level_types l on l.id = n.level_type_id
           where n.parent_id is null or not exists (select 1 from gov_library.nodes p where p.id = n.parent_id)
           order by l.position, n.sort_key`) as never,

  async get(tx, id) {
    // Pagina-type is het contract; de rij levert precies die kolommen.
    const [p] = await tx`
      select n.id, n.title, v.version, v.content, u.display_name as owner, gov_library.node_people(n.id) as people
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
    return { ...(p as object), level: trail[trail.length - 1]?.level ?? null, position: trail[trail.length - 1]?.position ?? null,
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

  // Voorbeeldvragen voor de startpagina: echte, goedgekeurde pagina's (RLS: alleen leesbaar), Proces/Taak vóór rest.
  async suggestions(tx, limit) {
    const rows = await tx`select n.title from gov_library.nodes n
      join gov_library.node_versions v on v.node_id = n.id and v.status = 'published'
      join gov_library.level_types l on l.id = n.level_type_id
      order by (l.position in (3, 4)) desc, v.created_at desc limit ${limit}`;
    return rows.map((r) => r.title as string);
  },

  // Positie van een Taak/Stap in het proces als tekst. RLS verbergt onzichtbare buren, takken springen erover
  // (visible_target), dus ook hier geldt: onzichtbaar bestaat niet. Alleen titels, geen inhoud van buren.
  async processText(tx, ids) {
    const out = new Map<string, string>();
    for (const id of ids) {
      const [n] = await tx`select n.id, n.title, n.parent_id, n.flow_kind, l.position, l.name as level, pl.name as parent_level, p.title as parent_title
        from gov_library.nodes n join gov_library.level_types l on l.id = n.level_type_id
        join gov_library.nodes p on p.id = n.parent_id join gov_library.level_types pl on pl.id = p.level_type_id
        where n.id = ${id} and l.position in (4, 5)`;
      if (!n) continue;
      const sib = await tx`select id, title, flow_kind, flow_parallel from gov_library.nodes where parent_id = ${n.parent_id} order by sort_key`;
      const i = sib.findIndex((s) => s.id === id);
      if (i < 0) continue;
      let a = i; while (a > 0 && sib[a].flow_parallel) a--;                       // groep = reeks met 'tegelijk'
      let b = i; while (b + 1 < sib.length && sib[b + 1].flow_parallel) b++;
      const group = sib.slice(a, b + 1).filter((s) => s.id !== id).map((s) => s.title as string);
      const lines = [`${n.level} ${i + 1} van ${sib.length} in ${String(n.parent_level).toLowerCase()} "${n.parent_title}".`];
      // Vorige/volgende is een hele groep als die uit tegelijk lopende onderdelen bestaat.
      let pa = a - 1; while (pa > 0 && sib[pa].flow_parallel) pa--;
      let nb = b + 1; while (nb + 1 < sib.length && sib[nb + 1].flow_parallel) nb++;
      const names = (x: number, y: number) => sib.slice(x, y + 1).map((s) => s.title).join(", ");
      lines.push(a > 0 ? `Daarvoor: ${names(pa, a - 1)}.` : "Dit is het eerste onderdeel.");
      lines.push(b + 1 < sib.length ? `Daarna: ${names(b + 1, nb)}.` : "Dit is het laatste onderdeel.");
      if (group.length) lines.push(`Loopt tegelijk met: ${group.join(", ")}.`);
      const deps = await tx`select a.title from gov_library.flow_dependencies d join gov_library.nodes a on a.id = d.after_id
        where d.node_id = ${id} order by a.title`;
      if (deps.length) lines.push(`Pas na: ${deps.map((d) => d.title).join(", ")}.`);
      if (n.flow_kind === "decision") {
        const br = await tx`select b.label, b.kind, b.end_label, t.title as target from gov_library.flow_branches b
          left join gov_library.nodes t on t.id = gov_library.visible_target(b.target_id) where b.decision_id = ${id} order by b.sort_key`;
        if (br.length) lines.push("Dit is een beslispunt. " + br.map((x) => `Bij "${x.label}": ` + (x.kind === "end" || (x.kind === "node" && !x.target)
          ? `einde${x.end_label ? ` (${x.end_label})` : ""}` : x.kind === "node" ? x.target : `door naar ${b + 1 < sib.length ? names(b + 1, nb) : "einde"}`) + ".").join(" "));
      }
      const inc = await tx`select d.title as decision, b.label from gov_library.flow_branches b join gov_library.nodes d on d.id = b.decision_id
        where b.kind = 'node' and gov_library.visible_target(b.target_id) = ${id} order by d.title, b.sort_key`;
      if (inc.length) lines.push(`Bereikt via beslispunt: ${inc.map((x) => `${x.decision} (${x.label})`).join(", ")}.`);
      out.set(id, lines.join(" "));
    }
    return out;
  },

  async graph(tx) {
    const rows = await tx`select n.id, n.parent_id, n.title, lt.name as type from gov_library.nodes n
      join gov_library.level_types lt on lt.id = n.level_type_id order by lt.position, n.sort_key limit 5000`;
    return rows.map((r) => ({ id: r.id, parent_id: r.parent_id, title: r.title, type: r.type }));
  },

  async titles(tx, ids) {
    if (!ids.length) return new Map();
    const rows = await tx`select id, title from gov_library.nodes where id = any(${ids}::uuid[])`;
    return new Map(rows.map((r) => [r.id as string, r.title as string]));
  },

  // Meldingen (bel): afgeleid uit voorstellen, reviewdatum en besluiten, laatste 30 dagen. Alleen wat deze gebruiker
  // mag zien: voorstel/review voor wie eigenaar is, besluit voor de voorsteller. Titel alleen als de pagina leesbaar is.
  async ownsAnything(tx) {
    const [{ ok }] = await tx`select exists (select 1 from gov_library.effective_access
      where user_id = app.current_user_id() and permission = 'own') as ok`;
    return ok;
  },
  async notifications(tx) {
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
    return items as never;
  },

  async proposals(tx) {
    return (await tx`
      select n.id as node_id, n.title, v.version, v.note, v.created_at, u.display_name as created_by,
             (select p.version from gov_library.node_versions p where p.node_id = n.id and p.status = 'published') as published_version
      from gov_library.node_versions v
      join gov_library.nodes n on n.id = v.node_id
      left join app.users u on u.id = v.created_by
      where v.status = 'proposed' and gov_library.can(n.id, 'own')
      order by v.created_at`) as never;
  },

  async reviewDue(tx) {
    return (await tx`
      select n.id, n.title, v.version, v.reviewed_at, v.reviewed_at + n.review_interval as due_at
      from gov_library.nodes n join gov_library.node_versions v on v.node_id = n.id and v.status = 'published'
      where n.review_interval is not null and v.reviewed_at + n.review_interval < now() and gov_library.can(n.id, 'own')
      order by due_at`) as never;
  },

  // Publiceren: alleen eigenaar. Vorige gepubliceerde versie wordt superseded.
  async publish(tx, id, v) {
    if (!(await tx`select gov_library.can(${id}, 'own') as ok`)[0].ok) return null;
    const [target] = await tx`select status from gov_library.node_versions where node_id = ${id} and version = ${v}`;
    if (!target || !["draft", "proposed"].includes(target.status)) return null;
    await tx`update gov_library.node_versions set status = 'superseded' where node_id = ${id} and status = 'published'`;
    return (await tx`update gov_library.node_versions set status = 'published', reviewed_at = now(), reviewed_by = app.current_user_id()
      where node_id = ${id} and version = ${v} returning version, status, reviewed_at`)[0] as never ?? null;
  },

  // Afwijzen: alleen eigenaar, alleen een voorstel. Afgewezen is definitief (trigger).
  async reject(tx, id, v, reason) {
    if (!(await tx`select gov_library.can(${id}, 'own') as ok`)[0].ok) return null;
    return (await tx`update gov_library.node_versions set status = 'rejected', review_note = ${reason},
        reviewed_at = now(), reviewed_by = app.current_user_id()
      where node_id = ${id} and version = ${v} and status = 'proposed'
      returning version, status, review_note`)[0] as never ?? null;
  },

  async confirmReview(tx, id) {
    if (!(await tx`select gov_library.can(${id}, 'own') as ok`)[0].ok) return null;
    return (await tx`update gov_library.node_versions set reviewed_at = now(), reviewed_by = app.current_user_id()
      where node_id = ${id} and status = 'published' returning version, reviewed_at`)[0] as never ?? null;
  },

  async overview(tx) {
    const waiting = await tx`select n.id, n.title, v.version, v.created_at from gov_library.node_versions v
      join gov_library.nodes n on n.id = v.node_id where v.status = 'proposed' and gov_library.can(n.id, 'own')
      order by v.created_at limit 20`;
    const due = await tx`select n.id, n.title, v.reviewed_at + n.review_interval as due_at
      from gov_library.nodes n join gov_library.node_versions v on v.node_id = n.id and v.status = 'published'
      where n.review_interval is not null and v.reviewed_at + n.review_interval < now() and gov_library.can(n.id, 'own')
      order by due_at limit 20`;
    // Taken (positie 4) per kast (positie 2), alleen wat de gebruiker mag zien (RLS).
    const taken = await tx`with recursive t as (
        select n.id, n.id as kast_id from gov_library.nodes n join gov_library.level_types l on l.id = n.level_type_id and l.position = 2
        union all select c.id, t.kast_id from gov_library.nodes c join t on c.parent_id = t.id)
      select k.id as kast_id, k.title as kast, n.id, n.title, p.title as parent,
        exists (select 1 from gov_library.node_versions v where v.node_id = n.id and v.status = 'published') as ready
      from t join gov_library.nodes n on n.id = t.id join gov_library.level_types l on l.id = n.level_type_id and l.position = 4
      join gov_library.nodes k on k.id = t.kast_id left join gov_library.nodes p on p.id = n.parent_id
      order by k.title, n.title`;
    const [{ name: taakNaam }] = await tx`select coalesce((select name from gov_library.level_types where position = 4), 'Taak') as name`;
    const perKast = new Map<string, { id: string; title: string; total: number; ready: number }>();
    for (const r of taken) {
      const k = perKast.get(r.kast_id as string) ?? { id: r.kast_id as string, title: r.kast as string, total: 0, ready: 0 };
      k.total++; if (r.ready) k.ready++;
      perKast.set(k.id, k);
    }
    return {
      waiting: waiting.map((r) => ({ id: r.id as string, title: r.title as string, version: r.version as number, created_at: new Date(r.created_at as string).toISOString() })),
      review_due: due.map((r) => ({ id: r.id as string, title: r.title as string, due_at: new Date(r.due_at as string).toISOString() })),
      items: { label: taakNaam, total: taken.length, ready: taken.filter((r) => r.ready).length },
      gaps: taken.filter((r) => !r.ready).slice(0, 10).map((r) => ({ id: r.id as string, title: r.title as string, path: (r.parent as string | null) ? `${r.kast} › ${r.parent}` : (r.kast as string) })),
      groups: [...perKast.values()],
    };
  },

  async myHealth(tx) {
    const rows = await tx`select n.id, n.title,
        exists (select 1 from gov_library.node_versions v where v.node_id = n.id and v.status = 'published') as written,
        exists (select 1 from gov_library.node_versions v where v.node_id = n.id and v.status = 'published'
          and n.review_interval is not null and v.reviewed_at + n.review_interval < now()) as overdue
      from gov_library.nodes n join gov_library.level_types l on l.id = n.level_type_id and l.position = 4
      where gov_library.can(n.id, 'own') order by n.title`;
    return {
      total: rows.length,
      ok: rows.filter((r) => r.written && !r.overdue).length,
      unwritten: rows.filter((r) => !r.written).length,
      overdue: rows.filter((r) => r.overdue).length,
      gaps: rows.filter((r) => !r.written || r.overdue).slice(0, 10).map((r) => ({ id: r.id as string, title: r.title as string })),
    };
  },

  async deliveredCounts(tx) {
    const [r] = await tx`select now_n, before_n from gov_library.my_delivery_counts()`;
    return { now: (r?.now_n as number) ?? 0, before: (r?.before_n as number) ?? 0 };
  },

  async captureOverview(tx) {
    const [imp] = await tx`select count(*)::int as n from gov_library.version_sources where created_at > now() - interval '30 days'`;
    const mine = await tx`select n.id, n.title, v.version, v.created_at from gov_library.node_versions v join gov_library.nodes n on n.id = v.node_id
      where v.status = 'proposed' and v.created_by = app.current_user_id() order by v.created_at limit 20`;
    const stale = await tx`select n.id, n.title, floor(extract(epoch from now() - v.created_at) / 86400)::int as days
      from gov_library.node_versions v join gov_library.nodes n on n.id = v.node_id
      where v.status = 'draft' and v.created_by = app.current_user_id() and v.created_at < now() - interval '7 days'
      order by v.created_at limit 10`;
    // Lege plekken: processen (positie 3) zonder taken en taken (positie 4) zonder stappen, alleen waar de lezer aan mag bijdragen.
    const empty = await tx`select n.id, n.title, l.position as pos, l.name as level,
        (select string_agg(p.title, ' › ' order by d.depth desc) from (
          with recursive up as (select n.parent_id as id, 1 as depth union all select x.parent_id, up.depth + 1 from gov_library.nodes x join up on x.id = up.id)
          select id, depth from up where id is not null) d join gov_library.nodes p on p.id = d.id) as path
      from gov_library.nodes n join gov_library.level_types l on l.id = n.level_type_id and l.position in (3, 4)
      where not exists (select 1 from gov_library.nodes c where c.parent_id = n.id) and gov_library.can(n.id, 'contribute')
      order by l.position, n.title`;
    const iso = (d: unknown) => new Date(d as string).toISOString();
    return {
      imported: imp.n as number,
      mine_waiting: mine.map((r) => ({ id: r.id as string, title: r.title as string, version: r.version as number, created_at: iso(r.created_at) })),
      stale_drafts: stale.map((r) => ({ id: r.id as string, title: r.title as string, days: r.days as number })),
      empty_total: empty.length,
      empty: empty.slice(0, 10).map((r) => ({ id: r.id as string, title: r.title as string, level: r.level as string, action: r.pos === 3 ? "import" as const : "describe" as const, path: (r.path as string | null) ?? null })),
    };
  },

  async openProposals(tx, ids) {
    if (!ids.length) return new Map();
    const rows = await tx`select distinct on (v.node_id) v.node_id as id, n.title, v.version
      from gov_library.node_versions v join gov_library.nodes n on n.id = v.node_id
      where v.status = 'proposed' and v.node_id = any(${ids}::uuid[]) order by v.node_id, v.version desc`;
    return new Map(rows.map((r) => [r.id as string, { title: r.title as string, version: r.version as number }]));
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
