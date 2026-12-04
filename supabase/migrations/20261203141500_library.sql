-- Bibliotheek: indeling (level_types), knopenboom (nodes), versies, toekenningen (grants)
-- en vooraf berekende rechten (effective_access). RLS op content leest alleen effective_access.
--
-- Effectief recht van gebruiker u op knoop n voor p (read < contribute < own):
--   A. via rol: een toewijzing van u heeft node.<p of hoger> met een scope die de afdeling van n dekt,
--      en het niveau van u is gelijk aan of hoger dan het niveau van n
--      (hoger alleen als visible_upward; zo blijven bijv. HR-dossiers op één niveau);
--   B. via toekenning: een grant op n of een voorouder (tot de eerste inherit = false) voor u,
--      een groep van u, een rol van u of een afdeling van u (optioneel vanaf niveau X),
--      én u heeft ergens het rolrecht node.<p of hoger> (rol-recht ∩ toekenning);
--   C. als eigenaar van n of van een voorouder (tot de eerste inherit = false): alles.
-- Met scope department_tree ziet iemand ook content van bovenliggende afdelingen (alleen lezen).
-- Afdeling en niveau erven van de bovenliggende knoop als ze leeg zijn.

create table app.level_types (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references app.tenants (id) on delete cascade,
  name          text not null,
  position      int  not null check (position > 0),
  is_fixed      boolean not null default false,
  unique (tenant_id, id),
  unique (tenant_id, position)
);

create table app.nodes (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references app.tenants (id) on delete cascade,
  parent_id       uuid,
  level_type_id   uuid not null,
  title           text not null check (length(trim(title)) > 0),
  owner_user_id   uuid,
  inherit         boolean not null default true,   -- false: rechten en eigenaarschap van boven stoppen hier
  visible_upward  boolean not null default true,   -- false: alleen het eigen niveau ziet dit, niet hogere
  department_id   uuid,
  org_level_id    uuid,
  review_interval interval,
  created_at      timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, parent_id)     references app.nodes (tenant_id, id)       on delete cascade,
  foreign key (tenant_id, level_type_id) references app.level_types (tenant_id, id),
  foreign key (tenant_id, owner_user_id) references app.users (tenant_id, id),
  foreign key (tenant_id, department_id) references app.departments (tenant_id, id),
  foreign key (tenant_id, org_level_id)  references app.org_levels (tenant_id, id),
  check (parent_id is distinct from id)
);
create index on app.nodes (tenant_id, parent_id);

create table app.node_versions (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null,
  node_id       uuid not null,
  version       int  not null check (version > 0),
  status        text not null default 'draft' check (status in ('draft', 'proposed', 'published', 'superseded')),
  content       jsonb not null default '{}'::jsonb,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  reviewed_at   timestamptz,
  reviewed_by   uuid,
  unique (tenant_id, id),
  unique (tenant_id, node_id, version),
  foreign key (tenant_id, node_id) references app.nodes (tenant_id, id) on delete cascade
);
create unique index node_versions_one_published on app.node_versions (tenant_id, node_id) where status = 'published';

create table app.grants (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null,
  node_id        uuid not null,
  subject_type   text not null check (subject_type in ('user', 'group', 'role', 'department')),
  subject_id     uuid not null,
  min_level_rank int check (min_level_rank > 0),  -- alleen bij department: vanaf dit niveau (1 = hoogst)
  permission     text not null check (permission in ('read', 'contribute', 'own')),
  created_at     timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, node_id, subject_type, subject_id, permission),
  foreign key (tenant_id, node_id) references app.nodes (tenant_id, id) on delete cascade,
  check (min_level_rank is null or subject_type = 'department')
);

create table app.effective_access (
  tenant_id     uuid not null,
  user_id       uuid not null,
  node_id       uuid not null,
  permission    text not null check (permission in ('read', 'contribute', 'own')),
  primary key (tenant_id, user_id, node_id, permission),
  foreign key (tenant_id, user_id) references app.users (tenant_id, id) on delete cascade,
  foreign key (tenant_id, node_id) references app.nodes (tenant_id, id) on delete cascade
);
create index on app.effective_access (tenant_id, node_id);

-- Cycli in de knopenboom voorkomen.
create function app.nodes_no_cycle() returns trigger
language plpgsql as $$
begin
  if new.parent_id is not null and exists (
    with recursive up as (
      select n.id, n.parent_id from app.nodes n where n.id = new.parent_id
      union all
      select n.id, n.parent_id from app.nodes n join up on n.id = up.parent_id
    )
    select 1 from up where up.id = new.id
  ) then
    raise exception 'node cycle' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger no_cycle before insert or update of parent_id on app.nodes
  for each row execute function app.nodes_no_cycle();

-- ---------------------------------------------------------------------------
-- Herberekening per tenant
-- ---------------------------------------------------------------------------
create function app.recompute_access(p_tenant uuid) returns void
language sql security definer set search_path = ''
as $$
  delete from app.effective_access where tenant_id = p_tenant;

  insert into app.effective_access (tenant_id, user_id, node_id, permission)
  with recursive
  dept_closure as (           -- (voorouder, afdeling) incl. zichzelf
    select d.id as anc, d.id as dept from app.departments d where d.tenant_id = p_tenant
    union all
    select c.anc, d.id from app.departments d join dept_closure c on d.parent_id = c.dept
    where d.tenant_id = p_tenant
  ),
  tree as (                   -- afdeling/niveau geërfd; path = knopen waarvan grants/eigenaar doorwerken
    select n.id, n.department_id as dept, l.rank as lrank, n.visible_upward as vu, array[n.id] as path
    from app.nodes n left join app.org_levels l on l.id = n.org_level_id
    where n.tenant_id = p_tenant and n.parent_id is null
    union all
    select c.id, coalesce(c.department_id, t.dept), coalesce(l.rank, t.lrank), c.visible_upward and t.vu,
           case when c.inherit then t.path || c.id else array[c.id] end
    from app.nodes c join tree t on c.parent_id = t.id
    left join app.org_levels l on l.id = c.org_level_id
  ),
  assign as (                 -- toewijzingen van actieve gebruikers met rolrechten op knopen
    select ur.user_id, ur.department_id as adept, l.rank as arank, ur.role_id, rp.scope,
           case rp.permission_code when 'node.read' then 1 when 'node.contribute' then 2 else 3 end as plevel
    from app.user_roles ur
    join app.users u on u.id = ur.user_id and u.status = 'active'
    join app.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
    left join app.org_levels l on l.id = ur.org_level_id
    where ur.tenant_id = p_tenant and rp.permission_code in ('node.read', 'node.contribute', 'node.own')
  ),
  max_role as (               -- hoogste rolrecht op knopen per gebruiker, ongeacht scope
    select user_id, max(plevel) as plevel from assign group by user_id
  ),
  via_role as (
    select a.user_id, t.id as node_id,
           max(case
                 when a.scope = 'organization' or a.adept is null
                   or (a.scope = 'own_department' and t.dept = a.adept)
                   or (a.scope = 'department_tree'
                       and exists (select 1 from dept_closure dc where dc.anc = a.adept and dc.dept = t.dept))
                 then a.plevel
                 else 1   -- bovenliggende afdeling: alleen lezen (besluit Guus 3 dec)
               end) as plevel
    from assign a join tree t on
      (a.scope = 'organization' or a.adept is null
        or (t.dept is not null and a.scope = 'own_department' and t.dept = a.adept)
        or (t.dept is not null and a.scope = 'department_tree'
            and exists (select 1 from dept_closure dc where dc.anc = a.adept and dc.dept = t.dept))
        or (t.dept is not null and a.scope = 'department_tree'
            and exists (select 1 from dept_closure dc where dc.anc = t.dept and dc.dept = a.adept)))
      and (t.lrank is null
        or (a.arank is not null and (a.arank = t.lrank or (t.vu and a.arank < t.lrank))))
    group by a.user_id, t.id
  ),
  subjects as (               -- alle subjecten waar een gebruiker onder valt
    select u.id as user_id, 'user'::text as stype, u.id as sid, null::int as arank
    from app.users u where u.tenant_id = p_tenant and u.status = 'active'
    union all
    select gm.user_id, 'group', gm.group_id, null from app.group_members gm where gm.tenant_id = p_tenant
    union all
    select a.user_id, 'role', a.role_id, null from assign a
    union all
    select ur.user_id, 'department', dc.anc, l.rank
    from app.user_roles ur
    join dept_closure dc on dc.dept = ur.department_id
    left join app.org_levels l on l.id = ur.org_level_id
    where ur.tenant_id = p_tenant
  ),
  via_grant as (
    select s.user_id, t.id as node_id,
           max(case g.permission when 'read' then 1 when 'contribute' then 2 else 3 end) as plevel
    from tree t
    join app.grants g on g.tenant_id = p_tenant and g.node_id = any (t.path)
    join subjects s on s.stype = g.subject_type and s.sid = g.subject_id
      and (g.min_level_rank is null or (s.arank is not null and s.arank <= g.min_level_rank))
    group by s.user_id, t.id
  ),
  via_owner as (
    select n.owner_user_id as user_id, t.id as node_id, 3 as plevel
    from tree t join app.nodes n on n.id = any (t.path) and n.owner_user_id is not null
  ),
  combined as (
    select user_id, node_id, plevel from via_role
    union all
    select g.user_id, g.node_id, least(g.plevel, m.plevel) from via_grant g join max_role m using (user_id)
    union all
    select user_id, node_id, plevel from via_owner
  ),
  best as (
    select c.user_id, c.node_id, max(c.plevel) as plevel
    from combined c join app.users u on u.id = c.user_id and u.status = 'active'
    group by c.user_id, c.node_id
  )
  select p_tenant, b.user_id, b.node_id, p.name
  from best b
  join (values (1, 'read'), (2, 'contribute'), (3, 'own')) as p(lvl, name) on p.lvl <= b.plevel;
$$;
revoke all on function app.recompute_access(uuid) from public;

-- Statement-trigger: herbereken voor elke geraakte tenant.
create function app.trigger_recompute() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare t uuid;
begin
  for t in execute format(
    'select distinct tenant_id from %s',
    case tg_op when 'DELETE' then 'old_rows' else 'new_rows' end)
  loop
    perform app.recompute_access(t);
  end loop;
  return null;
end $$;

do $$
declare tbl text;
begin
  foreach tbl in array array['nodes', 'grants', 'user_roles', 'role_permissions', 'departments',
                             'org_levels', 'group_members', 'users'] loop
    execute format('create trigger recompute_ins after insert on app.%I referencing new table as new_rows
                    for each statement execute function app.trigger_recompute()', tbl);
    execute format('create trigger recompute_upd after update on app.%I referencing new table as new_rows
                    for each statement execute function app.trigger_recompute()', tbl);
    execute format('create trigger recompute_del after delete on app.%I referencing old table as old_rows
                    for each statement execute function app.trigger_recompute()', tbl);
  end loop;
end $$;

-- Hulpfunctie voor policies.
create function app.can(p_node uuid, p_permission text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from app.effective_access ea
    where ea.tenant_id = app.current_tenant() and ea.user_id = app.current_user_id()
      and ea.node_id = p_node and ea.permission = p_permission)
$$;

-- ---------------------------------------------------------------------------
-- Audit, RLS, policies
-- ---------------------------------------------------------------------------
do $$
declare tbl text;
begin
  foreach tbl in array array['level_types', 'nodes', 'node_versions', 'grants'] loop
    execute format('create trigger audit after insert or update or delete on app.%I
                    for each row execute function app.audit_row()', tbl);
  end loop;
  foreach tbl in array array['level_types', 'nodes', 'node_versions', 'grants', 'effective_access'] loop
    execute format('alter table app.%I enable row level security', tbl);
    execute format('alter table app.%I force row level security', tbl);
  end loop;
end $$;

-- Indeling: iedereen in de tenant leest; access.manage beheert.
create policy tenant_read   on app.level_types for select to nordstyr_user using (tenant_id = app.current_tenant());
create policy manage_insert on app.level_types for insert to nordstyr_user
  with check (tenant_id = app.current_tenant() and app.has_permission('access.manage'));
create policy manage_update on app.level_types for update to nordstyr_user
  using (tenant_id = app.current_tenant() and app.has_permission('access.manage') and not is_fixed)
  with check (tenant_id = app.current_tenant() and app.has_permission('access.manage'));
create policy manage_delete on app.level_types for delete to nordstyr_user
  using (tenant_id = app.current_tenant() and app.has_permission('access.manage') and not is_fixed);

-- Knopen: zichtbaar met leesrecht (of als eigenaar, nodig voor RETURNING bij aanmaken).
create policy node_read on app.nodes for select to nordstyr_user
  using (tenant_id = app.current_tenant() and (app.can(id, 'read') or owner_user_id = app.current_user_id()));
create policy node_insert on app.nodes for insert to nordstyr_user
  with check (tenant_id = app.current_tenant() and owner_user_id = app.current_user_id() and (
    (parent_id is null and app.has_permission('node.own', department_id))
    or (parent_id is not null and app.can(parent_id, 'own'))));
create policy node_update on app.nodes for update to nordstyr_user
  using (tenant_id = app.current_tenant() and app.can(id, 'own'))
  with check (tenant_id = app.current_tenant()
    and (parent_id is null or app.can(parent_id, 'own') or parent_id = (select n.parent_id from app.nodes n where n.id = nodes.id)));
create policy node_delete on app.nodes for delete to nordstyr_user
  using (tenant_id = app.current_tenant() and app.can(id, 'own'));

-- Versies: lezers zien alleen published; bijdragers ook concepten en voorstellen.
-- Publiceren (status published/superseded) mag alleen een eigenaar.
create policy version_read on app.node_versions for select to nordstyr_user
  using (tenant_id = app.current_tenant() and (
    (status = 'published' and app.can(node_id, 'read')) or app.can(node_id, 'contribute')));
create policy version_insert on app.node_versions for insert to nordstyr_user
  with check (tenant_id = app.current_tenant() and created_by = app.current_user_id() and (
    (status in ('draft', 'proposed') and app.can(node_id, 'contribute')) or app.can(node_id, 'own')));
create policy version_update on app.node_versions for update to nordstyr_user
  using (tenant_id = app.current_tenant() and app.can(node_id, 'contribute'))
  with check (tenant_id = app.current_tenant() and (
    (status in ('draft', 'proposed') and app.can(node_id, 'contribute')) or app.can(node_id, 'own')));

-- Toekenningen: eigenaar van de knoop of access.manage.
create policy grant_read on app.grants for select to nordstyr_user
  using (tenant_id = app.current_tenant() and (app.can(node_id, 'own') or app.has_permission('access.manage')));
create policy grant_write on app.grants for all to nordstyr_user
  using (tenant_id = app.current_tenant() and (app.can(node_id, 'own') or app.has_permission('access.manage')))
  with check (tenant_id = app.current_tenant() and (app.can(node_id, 'own') or app.has_permission('access.manage')));

-- effective_access: eigen rijen; access.manage ziet alles (wie-ziet-wat). Schrijven alleen via herberekening.
create policy own_rows on app.effective_access for select to nordstyr_user
  using (tenant_id = app.current_tenant() and (user_id = app.current_user_id() or app.has_permission('access.manage')));

grant select, insert, update, delete on app.level_types, app.nodes, app.node_versions, app.grants to nordstyr_user;
grant select on app.effective_access to nordstyr_user;
grant execute on function app.can(uuid, text) to nordstyr_user;
